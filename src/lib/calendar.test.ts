import { describe, expect, it } from 'vitest';
import { parseCalendar, parseLocation, readCalendarUrl } from '../../supabase/functions/calendar-sync/parse';
import { STATE_BY_NAME } from '../../supabase/functions/_shared/ical';
import { US_STATES } from './states';

const event = (uid: string, ...lines: string[]) => ['BEGIN:VEVENT', `UID:${uid}`, ...lines, 'END:VEVENT'];
const calendar = (...events: string[][]) => ['BEGIN:VCALENDAR', 'X-WR-TIMEZONE:America/New_York', ...events.flat(), 'END:VCALENDAR', ''].join('\r\n');
const from = 'ORGANIZER;CN="Doe, Pat":mailto:Pat@Example.org';

describe('team calendar link', () => {
  it('accepts only the secret iCal address', () => {
    expect(readCalendarUrl(' https://calendar.google.com/calendar/ical/team%40gmail.com/private-ab12/basic.ics ')).toEqual({
      url: 'https://calendar.google.com/calendar/ical/team%40gmail.com/private-ab12/basic.ics', address: 'team@gmail.com' });
    for (const bad of ['', 'team@gmail.com', 'https://calendar.google.com/calendar/ical/team%40gmail.com/public/basic.ics',
      'https://calendar.google.com.example.com/calendar/ical/t%40g.com/private-a/basic.ics', 'http://calendar.google.com/calendar/ical/t%40g.com/private-a/basic.ics',
      'https://calendar.google.com/calendar/ical/%E0%A4%A/private-a/basic.ics', 'https://calendar.google.com/calendar/u/0/r']) {
      expect(readCalendarUrl(bad), bad).toBeNull();
    }
  });
});

describe('Outlook locations', () => {
  it('knows every state by name', () => {
    expect([...STATE_BY_NAME]).toEqual(US_STATES.map((s) => [s.name.toLowerCase(), s.code]));
  });
  it.each([
    ['Tucson, AZ ', null, 'Tucson', 'AZ', null],
    ['Tucson, Arizona', null, 'Tucson', 'AZ', null],
    ['Charleston, West Virginia 25301', null, 'Charleston', 'WV', '25301'],
    ['186 Robin Rd, Newtown, Pennsylvania 18940, United States', '186 Robin Rd', 'Newtown', 'PA', '18940'],
    ['Tucson, AZ 85719 (4041 E Lester St, Tucson, AZ, United States)', null, 'Tucson', 'AZ', '85719'],
    ['Loews Ventana Canyon Resort (7000 N Resort Dr, Tucson, Arizona 85750, United States)', '7000 N Resort Dr', 'Tucson', 'AZ', '85750'],
    ['Microsoft Teams Meeting; Orlando, FL', null, 'Orlando', 'FL', null],
  ])('reads %s', (text, address, city, state, postal_code) => {
    expect(parseLocation(text)).toEqual({ address, city, state, postal_code });
  });
  it.each(['', 'Microsoft Teams Meeting', 'Tucson', 'Conference Room B', 'Toronto, ON', 'London, United Kingdom', 'https://zoom.us/j/123'])('does not guess at "%s"', (text) => {
    expect(parseLocation(text)).toBeNull();
  });
});

describe('team calendar reader', () => {
  it('reads all-day events, folded lines and the organizer', () => {
    const [e] = parseCalendar(calendar(event('a', 'DTSTART;VALUE=DATE:20270111', 'DTEND;VALUE=DATE:20270114', from, 'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:te', ' am@gmail.com', 'SUMMARY:Site\\, visit', 'LOCATION:Tucson\\, AZ ')));
    expect(e).toEqual({ uid: 'a', organizer: 'pat@example.org', name: 'Site, visit', place: 'Tucson, AZ', address: null, city: 'Tucson', state: 'AZ', postal_code: null, start_date: '2027-01-11', end_date: '2027-01-13', repeats: false });
  });
  it('puts timed events on the right local days', () => {
    const days = parseCalendar(calendar(
      event('evening', 'DTSTART:20270112T230000Z', 'DTEND:20270113T020000Z', from), // 6 to 9 PM Eastern
      event('midnight', 'DTSTART:20270112T140000Z', 'DTEND:20270114T050000Z', from), // ends at midnight
      event('zoned', 'DTSTART;TZID=America/Phoenix:20270112T200000', 'DTEND;TZID=America/Phoenix:20270113T080000', from),
      event('noend', 'DTSTART;VALUE=DATE:20270112', from),
    )).map((e) => [e.start_date, e.end_date]);
    expect(days).toEqual([['2027-01-12', '2027-01-12'], ['2027-01-12', '2027-01-13'], ['2027-01-12', '2027-01-13'], ['2027-01-12', '2027-01-12']]);
  });
  it('leaves out canceled events, ones with no organizer, and single dates of a repeating event', () => {
    const list = parseCalendar(calendar(
      event('x', 'DTSTART;VALUE=DATE:20270112', from, 'STATUS:CANCELLED'), event('y', 'DTSTART;VALUE=DATE:20270112'),
      event('z', 'DTSTART;VALUE=DATE:20270112', from, 'RRULE:FREQ=WEEKLY'), event('z', 'DTSTART;VALUE=DATE:20270119', from, 'RECURRENCE-ID;VALUE=DATE:20270118'),
    ));
    expect(list.map((e) => [e.uid, e.start_date, e.repeats])).toEqual([['z', '2027-01-12', true]]);
  });
  it('rejects anything that is not a whole calendar', () => {
    expect(() => parseCalendar('<html></html>')).toThrow();
    expect(() => parseCalendar('BEGIN:VCALENDAR\r\nBEGIN:VEVENT')).toThrow();
  });
});
