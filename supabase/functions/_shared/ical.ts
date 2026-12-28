// Reading iCalendar text and US addresses. No Deno or browser APIs, so the unit tests can run it.

export const STATE_CODES =
  'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA PR RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ');

/** In the same order as STATE_CODES. */
export const STATE_NAMES =
  'Alabama,Alaska,Arizona,Arkansas,California,Colorado,Connecticut,Delaware,District of Columbia,Florida,Georgia,Hawaii,Idaho,Illinois,Indiana,Iowa,Kansas,Kentucky,Louisiana,Maine,Maryland,Massachusetts,Michigan,Minnesota,Mississippi,Missouri,Montana,Nebraska,Nevada,New Hampshire,New Jersey,New Mexico,New York,North Carolina,North Dakota,Ohio,Oklahoma,Oregon,Pennsylvania,Puerto Rico,Rhode Island,South Carolina,South Dakota,Tennessee,Texas,Utah,Vermont,Virginia,Washington,West Virginia,Wisconsin,Wyoming'.split(',');
export const STATE_BY_NAME = new Map(STATE_NAMES.map((n, i) => [n.toLowerCase(), STATE_CODES[i]]));

export type Props = Record<string, { params: string; value: string }>;

export function readEvents(ics: string): Props[] {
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

export const unescape = (v: string | undefined) =>
  (v ?? '').replace(/\\([nN,;\\])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c)).trim();

export const isoDate = (v: string) => `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;

export function dayBefore(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export const dropCountry = (s: string) => s.replace(/,?\s+(USA|US|United States)\.?$/i, '').trim();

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

/** Throws unless the text is a whole calendar, so a cut-off or error page is never mistaken for an empty one. */
export function requireCalendar(ics: string, from: string) {
  if (!/^\uFEFF?\s*BEGIN:VCALENDAR/.test(ics) || !/END:VCALENDAR\s*$/.test(ics)) {
    throw new Error(`${from} didn't send back a complete calendar. Try again later.`);
  }
}
