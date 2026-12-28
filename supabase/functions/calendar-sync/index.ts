// Turns events on the team's Google Calendar into trips for whoever organized them.
//   connect    (admins)              saves the calendar's private link
//   sync       (anyone signed in)    checks the calendar now
//   scheduled  (the database's job)  the same check, proving itself with a secret
// The link is never returned, logged or put in an error message.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { FeedError, fetchCalendar } from '../_shared/feed.ts';
import { locate } from '../_shared/geo.ts';
import { findExisting } from '../_shared/match.ts';
import { normalizeCalendarUrl, parseCalendar, readCalendarUrl, type CalendarEvent } from './parse.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const MAX_LOOKUPS = 25; // map lookups in one check; the rest wait for the next one

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
const fail = (status: number, error: string) => json(status, { error });

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

type Fields = Omit<CalendarEvent, 'organizer' | 'repeats'>;
interface Item extends Fields {
  user_id: string;
  status: 'new' | 'added' | 'skipped';
  reason: string | null;
  trip_id: string | null;
  misses: number;
}
interface TripRow { id: string; user_id: string; state: string; start_date: string; end_date: string }

function must<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

async function readEvents(url: string): Promise<CalendarEvent[]> {
  const text = await fetchCalendar(url, 'Google Calendar', normalizeCalendarUrl);
  try {
    return parseCalendar(text);
  } catch (e) {
    throw new FeedError((e as Error).message);
  }
}

async function applyEvents(events: CalendarEvent[]): Promise<{ matched: number; unknown: number }> {
  const people = new Map(must(await db.from('profiles').select('id, email')).map((p) => [p.email.toLowerCase(), p.id as string]));
  const items = new Map((must(await db.from('calendar_items').select('*')) as Item[]).map((i) => [`${i.user_id} ${i.uid}`, i]));
  const trips = must(await db.from('trips').select('id, user_id, state, start_date, end_date')) as TripRow[];
  const imported = new Set([...items.values()].map((i) => i.trip_id));
  // A day of slack, because this clock runs on UTC.
  const cutoff = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const row = (userId: string, uid: string) => ({ user_id: userId, uid });
  let lookups = 0;
  const lookup = async (p: Fields) => (lookups++ < MAX_LOOKUPS ? await locate({ ...p, city: p.city!, state: p.state! }) : null);
  const counts = { matched: 0, unknown: 0 };

  for (const { organizer, repeats, ...event } of events) {
    const userId = people.get(organizer);
    if (!userId) {
      if (event.end_date >= cutoff) counts.unknown++;
      continue;
    }
    if (event.end_date >= cutoff) counts.matched++;
    const key = `${userId} ${event.uid}`;
    const old = items.get(key);
    items.delete(key);
    if (!old && event.end_date < cutoff) continue;

    if (old?.status === 'added' && old.trip_id) {
      // Copy over only what changed in Outlook, so edits made in Team Tracker are kept.
      const next: Fields & { reason: string | null } = { ...event, reason: old.reason };
      const patch: Record<string, unknown> = {};
      if (event.name !== old.name) patch.event_name = event.name;
      if (event.start_date !== old.start_date || event.end_date !== old.end_date) {
        patch.start_date = event.start_date;
        patch.end_date = event.end_date;
      }
      if (event.place !== old.place) {
        const spot = event.city ? await lookup(event) : 'not found';
        if (spot === 'not found') next.reason = 'moved'; // ask the person to check it
        else if (spot) {
          Object.assign(patch, { address: event.address, city: event.city, state: event.state, postal_code: event.postal_code, ...spot });
          next.reason = null;
        } else next.place = old.place; // try again next time
      }
      if (Object.keys(patch).length) must(await db.from('trips').update(patch).eq('id', old.trip_id).eq('user_id', userId));
      must(await db.from('calendar_items').update({ ...next, misses: 0 }).match(row(userId, event.uid)));
      continue;
    }

    if (old && old.status !== 'new') {
      // Skipped, or added and then deleted in Team Tracker: keep it current, but leave it out.
      must(await db.from('calendar_items').update({ ...event, misses: 0 }).match(row(userId, event.uid)));
      continue;
    }

    // Waiting or brand new: add it if nothing stands in the way.
    let reason: string | null = null;
    let spot: Awaited<ReturnType<typeof locate>> = null;
    if (repeats) reason = 'repeats';
    else if (!event.city) reason = 'place';
    else if (findExisting(event, trips.filter((t) => t.user_id === userId), imported)) reason = 'duplicate';
    else if (old?.reason === 'not_found' && old.place === event.place) reason = 'not_found';
    else {
      spot = await lookup(event);
      if (spot === 'not found') reason = 'not_found';
    }
    const fresh = { ...row(userId, event.uid), ...event, reason, misses: 0 };
    if (old) must(await db.from('calendar_items').update(fresh).match(row(userId, event.uid)));
    else must(await db.from('calendar_items').upsert(fresh, { onConflict: 'user_id,uid', ignoreDuplicates: true }));
    if (spot && spot !== 'not found') {
      const id = must(await db.rpc('calendar_auto_add', { p_user: userId, p_uid: event.uid, p_latitude: spot.latitude, p_longitude: spot.longitude }));
      if (id) {
        imported.add(id);
        trips.push({ id, user_id: userId, state: event.state!, start_date: event.start_date, end_date: event.end_date });
      }
    }
  }

  // Whatever is left is gone from the calendar. It has to be gone twice in a row before its trip
  // is removed, and trips that are already over always stay.
  for (const gone of items.values()) {
    const where = row(gone.user_id, gone.uid);
    if (gone.end_date < cutoff && gone.status === 'added') continue;
    if (gone.misses < 1) {
      must(await db.from('calendar_items').update({ misses: gone.misses + 1 }).match(where));
      continue;
    }
    if (gone.status === 'added' && gone.trip_id) {
      must(await db.from('trips').delete().eq('id', gone.trip_id).eq('user_id', gone.user_id));
    }
    must(await db.from('calendar_items').delete().match(where));
  }
  return counts;
}

async function sync(url: string): Promise<{ error: string | null; matched: number; unknown: number }> {
  let error: string | null = null;
  let counts = { matched: 0, unknown: 0 };
  try {
    counts = await applyEvents(await readEvents(url));
  } catch (e) {
    error = e instanceof FeedError ? e.message : 'Something went wrong while checking the calendar. Try again later.';
    if (!(e instanceof FeedError)) console.error('calendar check failed:', (e as Error).message);
  }
  await db.from('team_calendar')
    .update(error ? { last_error: error } : { last_error: null, last_synced_at: new Date().toISOString() })
    .eq('only_row', true);
  return { error, ...counts };
}

async function savedUrl(): Promise<string | null> {
  return must(await db.from('team_calendar').select('feed_url').maybeSingle())?.feed_url ?? null;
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
    if (body.action === 'scheduled') {
      const { data: ok } = await db.rpc('tripit_check_secret', { p_secret: req.headers.get('x-cron-secret') ?? '' });
      if (ok !== true) return fail(403, 'Not allowed.');
    } else {
      const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
      const { data: caller, error } = await db.auth.getUser(jwt);
      if (error || !caller.user) return fail(401, 'Please sign in again.');
      const me = must(await db.from('profiles').select('role').eq('id', caller.user.id).maybeSingle());
      if (!me) return fail(403, 'Not allowed.');

      if (body.action === 'connect') {
        if (me.role !== 'admin') return fail(403, 'Only admins can connect the team calendar.');
        const link = typeof body.url === 'string' ? readCalendarUrl(body.url) : null;
        if (!link) return fail(400, "That doesn't look like the calendar's secret address. It should start with https://calendar.google.com/calendar/ical/ and end in /basic.ics, with \"private\" in the middle.");
        const events = await readEvents(link.url); // make sure it works before saving it
        // If this is a different calendar, forget the old one's events so their trips aren't treated as canceled.
        const uids = new Set(events.map((e) => e.uid));
        for (const i of must(await db.from('calendar_items').select('user_id, uid')) as Item[]) {
          if (!uids.has(i.uid)) must(await db.from('calendar_items').delete().match({ user_id: i.user_id, uid: i.uid }));
        }
        must(await db.from('team_calendar').upsert({ only_row: true, feed_url: link.url, address: link.address, last_error: null, last_synced_at: null }));
        must(await db.rpc('tripit_set_base_url', { p_url: Deno.env.get('SUPABASE_URL')! }));
      } else if (body.action !== 'sync') {
        return fail(400, 'Unknown action.');
      }
    }

    const url = await savedUrl();
    if (!url) return fail(400, 'The team calendar is not connected.');
    const { error, ...counts } = await sync(url);
    return error ? fail(502, error) : json(200, body.action === 'connect' ? { ok: true, ...counts } : { ok: true });
  } catch (e) {
    if (e instanceof FeedError) return fail(502, e.message);
    console.error('calendar-sync:', (e as Error).message);
    return fail(500, 'Something went wrong. Try again later.');
  }
});
