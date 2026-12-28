// Reads a TripIt calendar feed (iCalendar text) and picks out one entry per trip.
// No Deno or browser APIs here, so the site's unit tests can run it too.

export interface FeedTrip {
  tripit_id: string;
  name: string;
  place: string; // the location exactly as TripIt gives it
  address: string | null;
  city: string | null; // null when the place isn't a US "City, ST"
  state: string | null;
  postal_code: string | null;
  start_date: string; // YYYY-MM-DD
  end_date: string; // YYYY-MM-DD, last day of the trip
}

export const STATE_CODES =
  'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA PR RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ');

/** Returns a clean https address for a TripIt calendar link, or null if it isn't one. */
export function normalizeFeedUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim().replace(/^webcals?:\/\//i, 'https://').replace(/^http:\/\//i, 'https://'));
  } catch {
    return null;
  }
  const hostOk = url.hostname === 'tripit.com' || url.hostname.endsWith('.tripit.com');
  if (url.protocol !== 'https:' || !hostOk || url.port || url.username || url.password) return null;
  if (!/^\/feed\/ical\/[\w\-./]+\.ics$/i.test(url.pathname)) return null;
  return `https://${url.hostname}${url.pathname}`;
}

type Props = Record<string, { params: string; value: string }>;

function readEvents(ics: string): Props[] {
  const lines = ics.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const events: Props[] = [];
  let current: Props | null = null;
  let nested = 0; // inside a VALARM or similar
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { current = {}; nested = 0; continue; }
    if (!current) continue;
    if (line === 'END:VEVENT') { events.push(current); current = null; continue; }
    if (line.startsWith('BEGIN:')) { nested++; continue; }
    if (line.startsWith('END:')) { nested--; continue; }
    if (nested > 0) continue;
    const m = /^([A-Za-z-]+)((?:;(?:"[^"]*"|[^:"])*)?):(.*)$/.exec(line);
    if (m) current[m[1].toUpperCase()] = { params: m[2].toUpperCase(), value: m[3] };
  }
  return events;
}

const unescape = (v: string | undefined) =>
  (v ?? '').replace(/\\([nN,;\\])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c)).trim();

const isoDate = (v: string) => `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;

function dayBefore(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

const dropCountry = (s: string) => s.replace(/,?\s+(USA|US|United States)\.?$/i, '').trim();

/** "St. Petersburg, FL" -> city and state. Anything that isn't a US place gives null. */
export function parsePlace(place: string): { city: string; state: string } | null {
  const m = /^([^,]+),\s*([A-Z]{2})$/.exec(dropCountry(place));
  return m && STATE_CODES.includes(m[2]) && m[1].trim().length <= 120 ? { city: m[1].trim(), state: m[2] } : null;
}

/** "3400 Gulf Blvd, St Pete Beach, FL 33706, USA" -> its parts. Null if it isn't laid out clearly. */
export function parseAddress(text: string): { address: string; city: string; state: string; postal_code: string | null } | null {
  const m = /^(.+),\s*([^,]+),\s*([A-Z]{2})(?:,?\s+(\d{5}(?:-\d{4})?))?$/.exec(dropCountry(text.replace(/\s*\n\s*/g, ', ')));
  if (!m || !STATE_CODES.includes(m[3]) || m[1].length > 300 || m[2].length > 120) return null;
  return { address: m[1].trim(), city: m[2].trim(), state: m[3], postal_code: m[4] ?? null };
}

/** One entry per trip, with the first hotel's address when TripIt has a usable one. */
export function parseFeed(ics: string): FeedTrip[] {
  if (!/^\uFEFF?\s*BEGIN:VCALENDAR/.test(ics) || !/END:VCALENDAR\s*$/.test(ics)) {
    throw new Error("TripIt didn't send back a complete calendar. Try again later.");
  }
  const trips = new Map<string, FeedTrip>();
  const hotels = new Map<string, { at: string; location: string }[]>();

  for (const e of readEvents(ics)) {
    const description = unescape(e.DESCRIPTION?.value);
    const id = /tripit\.com\/trip\/show(?:\?|\/)id[=/](\d+)/.exec(description)?.[1];
    const start = e.DTSTART?.value ?? '';
    if (!id || !/^\d{8}/.test(start) || e.STATUS?.value === 'CANCELLED') continue;

    const allDay = /^\d{8}$/.test(start);
    if (allDay && /\/trip\/show\?id=|\bis in\b[^\n]*\bfrom\b/.test(description)) {
      const startDate = isoDate(start);
      const rawEnd = /^\d{8}$/.test(e.DTEND?.value ?? '') ? dayBefore(isoDate(e.DTEND.value)) : startDate;
      const place = unescape(e.LOCATION?.value);
      const where = parsePlace(place);
      trips.set(id, {
        tripit_id: id,
        name: (unescape(e.SUMMARY?.value) || 'TripIt trip').slice(0, 200),
        place: place.slice(0, 300),
        address: null,
        city: where?.city ?? null,
        state: where?.state ?? null,
        postal_code: null,
        start_date: startDate,
        end_date: rawEnd < startDate ? startDate : rawEnd,
      });
    } else if (/\[Lodging\]\s*Arrive/i.test(description)) {
      const list = hotels.get(id) ?? [];
      list.push({ at: start, location: unescape(e.LOCATION?.value) });
      hotels.set(id, list);
    }
  }

  for (const trip of trips.values()) {
    const stays = (hotels.get(trip.tripit_id) ?? []).sort((a, b) => a.at.localeCompare(b.at));
    // A hotel in another state is probably a stopover, so stay with the trip's own city.
    const hotel = stays.map((h) => parseAddress(h.location)).find((a) => a && a.state === trip.state);
    if (hotel) Object.assign(trip, hotel);
  }
  return [...trips.values()].sort((a, b) => a.start_date.localeCompare(b.start_date));
}
