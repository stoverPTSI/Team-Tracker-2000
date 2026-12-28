// Connects a person's private TripIt calendar link and keeps their imported trips up to date.
// Every action works only on the signed-in caller's own data. The one exception is "daily",
// which the database's scheduled job calls with a secret to refresh everyone.
// The link itself is never returned, logged or put in an error message.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { FeedError, fetchCalendar } from '../_shared/feed.ts';
import { locate } from '../_shared/geo.ts';
import { normalizeFeedUrl, parseFeed, type FeedTrip } from './parse.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
const fail = (status: number, error: string) => json(status, { error });

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function readTrips(feedUrl: string): Promise<FeedTrip[]> {
  const text = await fetchCalendar(feedUrl, 'TripIt', normalizeFeedUrl);
  try {
    return parseFeed(text);
  } catch (e) {
    throw new FeedError((e as Error).message);
  }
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
        const spot = t.city && t.state ? await locate({ ...t, city: t.city, state: t.state }) : null;
        if (spot && spot !== 'not found') {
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
