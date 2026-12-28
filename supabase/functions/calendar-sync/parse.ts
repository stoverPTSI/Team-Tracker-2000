// Reads the team's Google Calendar (iCalendar text): one entry per event, with who organized it.
// No Deno or browser APIs here, so the site's unit tests can run it too.
import { dayBefore, dropCountry, isoDate, parseAddress, parsePlace, readEvents, requireCalendar, STATE_CODES, unescape } from '../_shared/ical.ts';

export interface CalendarEvent {
  uid: string;
  organizer: string; // email, lower case
  name: string;
  place: string; // the location exactly as typed
  address: string | null;
  city: string | null; // null when the location isn't a clear US place
  state: string | null;
  postal_code: string | null;
  start_date: string; // YYYY-MM-DD
  end_date: string; // YYYY-MM-DD, last day
  repeats: boolean;
}

const STATE_NAMES =
  'Alabama,Alaska,Arizona,Arkansas,California,Colorado,Connecticut,Delaware,District of Columbia,Florida,Georgia,Hawaii,Idaho,Illinois,Indiana,Iowa,Kansas,Kentucky,Louisiana,Maine,Maryland,Massachusetts,Michigan,Minnesota,Mississippi,Missouri,Montana,Nebraska,Nevada,New Hampshire,New Jersey,New Mexico,New York,North Carolina,North Dakota,Ohio,Oklahoma,Oregon,Pennsylvania,Puerto Rico,Rhode Island,South Carolina,South Dakota,Tennessee,Texas,Utah,Vermont,Virginia,Washington,West Virginia,Wisconsin,Wyoming'.split(',');
export const STATE_BY_NAME = new Map(STATE_NAMES.map((n, i) => [n.toLowerCase(), STATE_CODES[i]]));
const FULL_STATE = new RegExp(`,\\s*(${STATE_NAMES.join('|')})(?=,?\\s*(?:\\d{5}(?:-\\d{4})?)?$)`, 'i');

/** Accepts only a Google Calendar "secret address in iCal format". Also gives the calendar's email address. */
export function readCalendarUrl(input: string): { url: string; address: string } | null {
  let url: URL;
  try {
    url = new URL(input.trim().replace(/^webcals?:\/\//i, 'https://'));
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'calendar.google.com' || url.port || url.username || url.password) return null;
  const m = /^\/calendar\/ical\/([^/]+)\/private-[\w-]+\/basic\.ics$/.exec(url.pathname);
  if (!m) return null;
  let address: string;
  try {
    address = decodeURIComponent(m[1]).toLowerCase();
  } catch {
    return null;
  }
  return /^[^\s@/]+@[^\s@/]+$/.test(address) ? { url: `https://calendar.google.com${url.pathname}`, address } : null;
}
export const normalizeCalendarUrl = (input: string) => readCalendarUrl(input)?.url ?? null;

type Place = Pick<CalendarEvent, 'address' | 'city' | 'state' | 'postal_code'>;

/** Understands what Outlook puts in a location: "Tucson, AZ", a full address, or a place name with the address in brackets. */
export function parseLocation(text: string): Place | null {
  const outside = text.replace(/\([^)]*\)/g, ' ');
  const inside = [...text.matchAll(/\(([^)]*)\)/g)].map((m) => m[1]);
  for (const part of [outside, ...inside].flatMap((s) => s.split(';'))) {
    const clean = dropCountry(part.replace(/\s+/g, ' ').trim()).replace(/,$/, '')
      .replace(FULL_STATE, (_, name: string) => `, ${STATE_BY_NAME.get(name.toLowerCase())}`);
    const full = parseAddress(clean);
    if (full) return full;
    const zip = /,?\s+(\d{5}(?:-\d{4})?)$/.exec(clean);
    const place = parsePlace(zip ? clean.slice(0, zip.index) : clean);
    if (place) return { address: null, ...place, postal_code: zip?.[1] ?? null };
  }
  return null;
}

/** The calendar day a start or end falls on, and whether it is exactly midnight. */
function readDay(prop: { params: string; value: string } | undefined, zone: string): { day: string; midnight: boolean } | null {
  const m = /^(\d{8})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(prop?.value ?? '');
  if (!m) return null;
  if (!m[5]) return { day: isoDate(m[1]), midnight: !m[2] || m[2] + m[3] + m[4] === '000000' };
  const at = new Date(`${isoDate(m[1])}T${m[2]}:${m[3]}:${m[4]}Z`);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, midnight: parts.hour + parts.minute + parts.second === '000000' };
}

export function parseCalendar(ics: string): CalendarEvent[] {
  requireCalendar(ics, 'Google Calendar');
  let zone = /^X-WR-TIMEZONE:(\S+)\s*$/m.exec(ics)?.[1] ?? 'America/New_York';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
  } catch {
    zone = 'America/New_York';
  }
  if (zone === 'UTC') zone = 'America/New_York';

  const events = new Map<string, CalendarEvent>();
  for (const e of readEvents(ics)) {
    const uid = e.UID?.value.trim();
    const organizer = /^mailto:(\S+@\S+)$/i.exec(e.ORGANIZER?.value.trim() ?? '')?.[1].toLowerCase();
    const start = readDay(e.DTSTART, zone);
    // A changed date within a repeating event comes as a separate entry; the main one is enough.
    if (!uid || !organizer || !start || e.STATUS?.value === 'CANCELLED' || e['RECURRENCE-ID']) continue;
    const end = readDay(e.DTEND, zone);
    let last = end ? (end.midnight ? dayBefore(end.day) : end.day) : start.day;
    if (last < start.day) last = start.day;
    const place = unescape(e.LOCATION?.value).slice(0, 500);
    events.set(uid, {
      uid,
      organizer,
      name: (unescape(e.SUMMARY?.value) || 'Outlook event').slice(0, 200),
      place,
      ...(parseLocation(place) ?? { address: null, city: null, state: null, postal_code: null }),
      start_date: start.day,
      end_date: last,
      repeats: Boolean(e.RRULE),
    });
  }
  return [...events.values()];
}
