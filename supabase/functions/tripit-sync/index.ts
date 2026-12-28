// Connects a person's private TripIt calendar link and keeps their imported trips up to date.
// Every action works only on the signed-in caller's own data. The one exception is "daily",
// which the database's scheduled job calls with a secret to refresh everyone.
// The link itself is never returned, logged or put in an error message.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { normalizeFeedUrl, parseFeed, type FeedTrip } from './parse.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const MAX_BYTES = 5_000_000;
// Local testing only: fetch feeds from this address instead of TripIt. Never set on the live project.
const TEST_ORIGIN = Deno.env.get('TRIPIT_TEST_ORIGIN');

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
const fail = (status: number, error: string) => json(status, { error });

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** An error whose message is safe and useful to show the person. */
class FeedError extends Error {}

async function fetchFeed(feedUrl: string): Promise<string> {
  let url = feedUrl;
  for (let hop = 0; hop < 4; hop++) {
    const target = TEST_ORIGIN ? TEST_ORIGIN + new URL(url).pathname : url;
    let res: Response;
    try {
      res = await fetch(target, { redirect: 'manual', signal: AbortSignal.timeout(20_000), headers: { Accept: 'text/calendar' } });
    } catch {
      throw new FeedError("Couldn't reach TripIt. Try again in a few minutes.");
    }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      const next = normalizeFeedUrl(new URL(res.headers.get('location') ?? '', url).href);
      if (!next) throw new FeedError("TripIt didn't accept this link. Copy the calendar link from TripIt again.");
      url = next;
      continue;
    }
    if ([401, 403, 404, 410].includes(res.status)) {
      await res.body?.cancel();
      throw new FeedError("TripIt didn't accept this link. If you reset it in TripIt, disconnect and paste the new one.");
    }
    if (!res.ok || !res.body) throw new FeedError(`TripIt had a problem (error ${res.status}). Try again later.`);

    const decoder = new TextDecoder();
    let text = '';
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > MAX_BYTES) throw new FeedError('The TripIt calendar is too large to read.');
      text += decoder.decode(chunk, { stream: true });
    }
    return text + decoder.decode();
  }
  throw new FeedError("Couldn't reach TripIt. Try again in a few minutes.");
}

async function readTrips(feedUrl: string): Promise<FeedTrip[]> {
  const text = await fetchFeed(feedUrl);
  try {
    return parseFeed(text);
  } catch (e) {
    throw new FeedError((e as Error).message);
  }
}

/** Finds a changed location on the map. Null means try again at the next sync. */
async function locate(t: FeedTrip): Promise<{ latitude: number; longitude: number } | null> {
  const base = { city: t.city!, state: t.state! };
  const tries: Record<string, string>[] = [base];
  if (t.address) tries.unshift({ ...base, street: t.address, ...(t.postal_code ? { postalcode: t.postal_code } : {}) });
  for (const params of tries) {
    const qs = new URLSearchParams({ format: 'jsonv2', countrycodes: 'us', limit: '1', ...params });
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?${qs}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'travel-map/1.0' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return null;
      const [hit] = await res.json();
      if (hit) return { latitude: Number(hit.lat), longitude: Number(hit.lon) };
    } catch {
      return null;
    }
    await new Promise((r) => setTimeout(r, 1100)); // the map service allows one lookup a second
  }
  return null;
}

type Item = FeedTrip & { user_id: string; status: 'new' | 'added' | 'skipped'; trip_id: string | null; missing: boolean };

function check(result: { error: { message: string } | null }) {
  if (result.error) throw new Error(result.error.message);
}

async function applyTrips(userId: string, trips: FeedTrip[]) {
  const { data, error } = await db.from('tripit_items').select('*').eq('user_id', userId);
  if (error) throw new Error(error.message);
  const items = new Map((data as Item[]).map((i) => [i.tripit_id, i]));
  // A day of slack, because this clock runs on UTC.
  const cutoff = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

  for (const found of trips) {
    const t = { ...found };
    const old = items.get(t.tripit_id);
    items.delete(t.tripit_id);
    if (!old) {
      if (t.end_date >= cutoff) {
        check(await db.from('tripit_items').upsert({ user_id: userId, ...t }, { onConflict: 'user_id,tripit_id', ignoreDuplicates: true }));
      }
      continue;
    }

    if (old.status === 'added' && old.trip_id) {
      // Copy over only what changed in TripIt, so edits made in Team Tracker are kept.
      const patch: Record<string, unknown> = {};
      if (t.name !== old.name) patch.event_name = t.name;
      if (t.start_date !== old.start_date || t.end_date !== old.end_date) {
        patch.start_date = t.start_date;
        patch.end_date = t.end_date;
      }
      const moved = (['address', 'city', 'state', 'postal_code'] as const).some((k) => t[k] !== old[k]);
      if (moved) {
        const spot = t.city && t.state ? await locate(t) : null;
        if (spot) {
          Object.assign(patch, { address: t.address, city: t.city, state: t.state, postal_code: t.postal_code, ...spot });
        } else {
          Object.assign(t, { place: old.place, address: old.address, city: old.city, state: old.state, postal_code: old.postal_code });
        }
      }
      if (Object.keys(patch).length) {
        check(await db.from('trips').update(patch).eq('id', old.trip_id).eq('user_id', userId));
      }
    }
    check(await db.from('tripit_items').update({ ...t, missing: false }).eq('user_id', userId).eq('tripit_id', t.tripit_id));
  }

  // Whatever is left is no longer in TripIt. Added trips are only flagged, never deleted.
  for (const gone of items.values()) {
    const row = () => db.from('tripit_items');
    if (gone.status === 'new' || (gone.status === 'skipped' && gone.end_date < cutoff)) {
      check(await row().delete().eq('user_id', userId).eq('tripit_id', gone.tripit_id).eq('status', gone.status));
    } else if (gone.status === 'added' && !gone.missing && gone.end_date >= cutoff) {
      check(await row().update({ missing: true }).eq('user_id', userId).eq('tripit_id', gone.tripit_id));
    }
  }
}

async function syncUser(userId: string, feedUrl: string): Promise<string | null> {
  let message: string | null = null;
  try {
    await applyTrips(userId, await readTrips(feedUrl));
  } catch (e) {
    message = e instanceof FeedError ? e.message : 'Something went wrong while syncing. Try again later.';
    if (!(e instanceof FeedError)) console.error('sync failed:', (e as Error).message);
  }
  await db.from('tripit_feeds')
    .update(message ? { last_error: message } : { last_error: null, last_synced_at: new Date().toISOString() })
    .eq('user_id', userId);
  return message;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return fail(405, 'Method not allowed');
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) ?? {};
  } catch {
    return fail(400, 'Invalid request.');
  }

  try {
    if (body.action === 'daily') {
      const { data: ok } = await db.rpc('tripit_check_secret', { p_secret: req.headers.get('x-cron-secret') ?? '' });
      if (ok !== true) return fail(403, 'Not allowed.');
      const { data, error } = await db.from('tripit_feeds').select('user_id, feed_url');
      if (error) throw new Error(error.message);
      let failed = 0;
      for (const f of data) if (await syncUser(f.user_id, f.feed_url)) failed++;
      return json(200, { synced: data.length - failed, failed });
    }

    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: caller, error: callerErr } = await db.auth.getUser(jwt);
    if (callerErr || !caller.user) return fail(401, 'Please sign in again.');
    const userId = caller.user.id;

    if (body.action === 'connect') {
      const url = typeof body.url === 'string' ? normalizeFeedUrl(body.url) : null;
      if (!url) return fail(400, "That doesn't look like a TripIt calendar link. It should contain tripit.com/feed/ical and end in .ics.");
      await readTrips(url); // make sure it works before saving it
      const { error } = await db.from('tripit_feeds').upsert({ user_id: userId, feed_url: url, last_error: null, last_synced_at: null });
      if (error?.code === '23505') return fail(409, 'That TripIt link is already connected to another person. Use the link from your own TripIt account.');
      if (error) throw new Error(error.message);
      check(await db.rpc('tripit_set_base_url', { p_url: Deno.env.get('SUPABASE_URL')! }));
      const problem = await syncUser(userId, url);
      return problem ? fail(502, problem) : json(200, { ok: true });
    }

    if (body.action === 'sync') {
      const { data: feed, error } = await db.from('tripit_feeds').select('feed_url').eq('user_id', userId).maybeSingle();
      if (error) throw new Error(error.message);
      if (!feed) return fail(400, 'TripIt is not connected.');
      const problem = await syncUser(userId, feed.feed_url);
      return problem ? fail(502, problem) : json(200, { ok: true });
    }
    return fail(400, 'Unknown action.');
  } catch (e) {
    if (e instanceof FeedError) return fail(502, e.message);
    console.error('tripit-sync:', (e as Error).message);
    return fail(500, 'Something went wrong. Try again later.');
  }
});
