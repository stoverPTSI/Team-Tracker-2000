import { describe, expect, it } from 'vitest';
import { parseAddress, parsePlace, STATE_CODES } from '../../supabase/functions/_shared/ical';
import { normalizeFeedUrl, parseFeed } from '../../supabase/functions/tripit-sync/parse';
import { US_STATES } from './states';
import { groupItems, type TripItItem } from './tripit';
import type { Trip } from './types';

const event = (...lines: string[]) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'];
const calendar = (...events: string[][]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.flat(), 'END:VCALENDAR', ''].join('\r\n');
const summary = (id: string, name: string, place: string, start: string, end: string) =>
  event(`DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${end}`, `SUMMARY:${name}`, `LOCATION:${place.replace(/,/g, '\\,')}`,
    `DESCRIPTION:Pat Doe is in ${place.replace(/,/g, '\\,')} from A to B\\nView and/or edit`, `  details in TripIt : https://www.tripit.com/trip/show?id=${id}\\n`);
const hotel = (id: string, at: string, place: string, kind = 'Arrive') =>
  event(`DTSTART:${at}`, `SUMMARY:Check-in: Hotel`, `LOCATION:${place.replace(/,/g, '\\,')}`,
    `DESCRIPTION:https://www.tripit.com/trip/show/id/${id}\\n\\n[Lodging] ${kind} Hotel`);

describe('TripIt calendar link', () => {
  it('accepts webcal and https links', () => {
    const want = 'https://www.tripit.com/feed/ical/private/AB12-CD/tripit.ics';
    expect(normalizeFeedUrl(' webcal://www.tripit.com/feed/ical/private/AB12-CD/tripit.ics ')).toBe(want);
    expect(normalizeFeedUrl('http://www.tripit.com/feed/ical/private/AB12-CD/tripit.ics')).toBe(want);
  });
  it('refuses anything else', () => {
    for (const bad of ['', 'hello', 'https://example.com/feed/ical/private/A/tripit.ics', 'https://tripit.com.example.com/feed/ical/a.ics',
      'https://eviltripit.com/feed/ical/a.ics', 'https://www.tripit.com/trips', 'https://www.tripit.com:8080/feed/ical/a.ics',
      'https://www.tripit.com@127.0.0.1/feed/ical/a.ics', 'file:///feed/ical/a.ics']) {
      expect(normalizeFeedUrl(bad), bad).toBeNull();
    }
  });
});

describe('TripIt calendar reader', () => {
  it('uses the same states as the rest of the app', () => {
    expect(STATE_CODES).toEqual(US_STATES.map((s) => s.code));
  });
  it('reads places and addresses', () => {
    expect(parsePlace('St. Petersburg, FL')).toEqual({ city: 'St. Petersburg', state: 'FL' });
    expect(parsePlace('Toronto, ON')).toBeNull();
    expect(parsePlace('London, United Kingdom')).toBeNull();
    expect(parseAddress('16800 Science Drive, Bowie, MD, 20715')).toEqual({ address: '16800 Science Drive', city: 'Bowie', state: 'MD', postal_code: '20715' });
    expect(parseAddress('3400 Gulf Blvd, St Pete Beach, FL 33706, USA')).toEqual({ address: '3400 Gulf Blvd', city: 'St Pete Beach', state: 'FL', postal_code: '33706' });
    expect(parseAddress('75 N. 16th Street, Suite 5, Phoenix, AZ 85020')?.address).toBe('75 N. 16th Street, Suite 5');
    expect(parseAddress('2001 E Highland Ave Phoenix Tax ID : US 85016 6025080937')).toBeNull();
  });
  it('makes one entry per trip with the last day included and the first hotel in the right state', () => {
    const trips = parseFeed(calendar(
      summary('2', 'Later\\, trip', 'Phoenix, AZ', '20270215', '20270218'),
      hotel('2', '20270215T190000Z', '2001 E Highland Ave Phoenix Tax ID : US 85016'),
      summary('1', 'Summit', 'St. Petersburg, FL', '20270117', '20270121'),
      hotel('1', '20270118T200000Z', '9 Second St, Tampa, FL 33601'),
      hotel('1', '20270116T200000Z', '5 Airport Rd, Newark, NJ 07114'),
      hotel('1', '20270117T200000Z', '3400 Gulf Blvd, St Pete Beach, FL 33706, USA'),
      event('DTSTART:20270117T100000Z', 'SUMMARY:AA1 PHL to TPA', 'DESCRIPTION:https://www.tripit.com/trip/show/id/1\\n[Flight] PHL to TPA'),
    ));
    expect(trips).toEqual([
      { tripit_id: '1', name: 'Summit', place: 'St. Petersburg, FL', address: '3400 Gulf Blvd', city: 'St Pete Beach', state: 'FL', postal_code: '33706', start_date: '2027-01-17', end_date: '2027-01-20' },
      { tripit_id: '2', name: 'Later, trip', place: 'Phoenix, AZ', address: null, city: 'Phoenix', state: 'AZ', postal_code: null, start_date: '2027-02-15', end_date: '2027-02-17' },
    ]);
  });
  it('rejects pages that are not a complete calendar', () => {
    expect(() => parseFeed('<html>Sign in</html>')).toThrow();
    expect(() => parseFeed('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\n')).toThrow();
    expect(parseFeed(calendar())).toEqual([]);
  });
});

describe('matching TripIt trips to existing ones', () => {
  const item = (id: string, state: string, start: string, end: string, more: Partial<TripItItem> = {}): TripItItem => ({
    tripit_id: id, name: id, place: '', address: null, city: 'X', state, postal_code: null, start_date: start, end_date: end, status: 'new', trip_id: null, missing: false, ...more,
  });
  const trip = (id: string, state: string, start: string, end: string) => ({ id, state, start_date: start, end_date: end }) as Trip;

  it('recognizes trips that were already typed in', () => {
    const trips = [trip('clearwater', 'FL', '2027-03-07', '2027-03-13'), trip('neca', 'FL', '2027-03-14', '2027-03-17'),
      trip('cdt', 'FL', '2027-03-17', '2027-03-24'), trip('phx', 'AZ', '2027-01-15', '2027-01-17')];
    const g = groupItems([
      item('nti', 'FL', '2027-03-07', '2027-03-09'), item('c3', 'FL', '2027-03-09', '2027-03-13'), item('d10', 'FL', '2027-03-14', '2027-03-17'),
      item('staff', 'FL', '2027-03-17', '2027-03-24'), item('onboard', 'AZ', '2027-01-15', '2027-01-20'), item('bowie', 'MD', '2027-01-08', '2027-01-11'),
    ], trips, '2027-01-01');
    expect(g.existing.map((e) => [e.item.tripit_id, e.trip.id])).toEqual([['onboard', 'phx'], ['nti', 'clearwater'], ['c3', 'clearwater'], ['d10', 'neca'], ['staff', 'cdt']]);
    expect(g.fresh.map((i) => i.tripit_id)).toEqual(['bowie']);
  });
  it('never matches a trip that came from a different TripIt trip', () => {
    const g = groupItems([item('a', 'FL', '2027-03-01', '2027-03-05', { status: 'added', trip_id: 't' }), item('b', 'FL', '2027-03-02', '2027-03-04')],
      [trip('t', 'FL', '2027-03-01', '2027-03-05')], '2027-01-01');
    expect(g.fresh.map((i) => i.tripit_id)).toEqual(['b']);
  });
  it('hides finished trips, lists skipped and deleted ones, and flags canceled ones', () => {
    const g = groupItems([
      item('old', 'FL', '2026-12-01', '2026-12-05'), item('no', 'FL', '2027-02-01', '2027-02-02', { status: 'skipped' }),
      item('deleted', 'FL', '2027-02-05', '2027-02-06', { status: 'added' }), item('gone', 'FL', '2027-03-01', '2027-03-05', { status: 'added', trip_id: 't', missing: true }),
    ], [trip('t', 'FL', '2027-03-01', '2027-03-05')], '2027-01-01');
    expect(g.fresh).toEqual([]);
    expect(g.skipped.map((i) => i.tripit_id)).toEqual(['no', 'deleted']);
    expect(g.missing.map((m) => m.trip.id)).toEqual(['t']);
  });
});
