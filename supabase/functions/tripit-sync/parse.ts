// Reads a TripIt calendar feed (iCalendar text) and picks out one entry per trip.
// No Deno or browser APIs here, so the site's unit tests can run it too.

import { dayBefore, isoDate, parseAddress, parsePlace, readEvents, requireCalendar, unescape } from '../_shared/ical.ts';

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

/** One entry per trip, with the first hotel's address when TripIt has a usable one. */
export function parseFeed(ics: string): FeedTrip[] {
  requireCalendar(ics, 'TripIt');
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
