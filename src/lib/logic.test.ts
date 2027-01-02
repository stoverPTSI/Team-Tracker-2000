import { describe, expect, it, vi } from 'vitest';
import { isValidEmail, isValidPassword, passwordProblems } from './password';
import { addDaysISO, formatRange, rangesOverlap, todayISO, tripsInWindow } from './dates';
import { geocode } from './geocode';
import { stillMatches, suggest, toPlace } from './suggest';
import { byLastName, colorFor, initials, lastFirstName, notTraveling, sortTrips, tripsForPeople, type DefaultLocation, type Profile } from './types';

describe('password rules', () => {
  it('accepts 8+ chars with lower, upper and number; special chars optional', () => {
    expect(isValidPassword('Abcdefg1')).toBe(true);
    expect(isValidPassword('Abcdef1!')).toBe(true);
  });
  it('rejects each missing requirement', () => {
    expect(passwordProblems('Abcde1')).toEqual(['At least 8 characters']);
    expect(passwordProblems('ABCDEFG1')).toEqual(['One lowercase letter']);
    expect(passwordProblems('abcdefg1')).toEqual(['One uppercase letter']);
    expect(passwordProblems('Abcdefgh')).toEqual(['One number']);
  });
  it('validates email usernames', () => {
    expect(isValidEmail('jane@example.org')).toBe(true);
    expect(isValidEmail('jane@example')).toBe(false);
    expect(isValidEmail('not an email')).toBe(false);
  });
});

describe('dates', () => {
  it('treats ranges as inclusive', () => {
    expect(rangesOverlap('2027-03-01', '2027-03-05', '2027-03-05', '2027-03-09')).toBe(true);
    expect(rangesOverlap('2027-03-01', '2027-03-04', '2027-03-05', '2027-03-09')).toBe(false);
  });
  it('finds trips active on a given day', () => {
    const trips = [
      { id: 'a', start_date: '2027-03-01', end_date: '2027-03-03' },
      { id: 'b', start_date: '2027-03-03', end_date: '2027-03-03' },
      { id: 'c', start_date: '2027-03-04', end_date: '2027-03-10' },
    ];
    expect(tripsInWindow(trips, '2027-03-03', '2027-03-03').map((t) => t.id)).toEqual(['a', 'b']);
  });
  it('adds days across month ends', () => {
    expect(addDaysISO('2027-01-30', 3)).toBe('2027-02-02');
    expect(todayISO(new Date(2027, 0, 5))).toBe('2027-01-05');
  });
  it('formats single-day and multi-day ranges', () => {
    expect(formatRange('2027-03-04', '2027-03-04')).toBe('Mar 4, 2027');
    expect(formatRange('2027-03-04', '2027-03-06')).toBe('Mar 4, 2027 – Mar 6, 2027');
  });
});

describe('geocode', () => {
  const ok = (rows: unknown[]) => Promise.resolve(new Response(JSON.stringify(rows), { status: 200 }));

  it('uses the street address when given', async () => {
    const fetchMock = vi.fn(() => ok([{ lat: '30.27', lon: '-97.74', display_name: 'Austin' }]));
    const r = await geocode({ address: '1100 Congress Ave', city: 'Austin', state: 'TX' }, fetchMock as unknown as typeof fetch);
    expect(r).toMatchObject({ latitude: 30.27, longitude: -97.74, precision: 'address' });
    const url = (fetchMock.mock.calls[0] as unknown as [string])[0];
    expect(url).toContain('street=1100+Congress+Ave');
    expect(url).toContain('state=Texas');
    expect(url).toContain('countrycodes=us');
  });

  it('falls back to city and state when the address is not found', async () => {
    const fetchMock = vi.fn().mockImplementationOnce(() => ok([])).mockImplementationOnce(() => ok([{ lat: '1', lon: '2', display_name: 'X' }]));
    const r = await geocode({ address: 'nowhere', city: 'Dayton', state: 'OH' }, fetchMock as unknown as typeof fetch);
    expect(r.precision).toBe('city');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('explains when nothing matches', async () => {
    const fetchMock = vi.fn(() => ok([]));
    await expect(geocode({ city: 'Qwzx', state: 'OH' }, fetchMock as unknown as typeof fetch)).rejects.toThrow(/Couldn't find/);
  });
});

describe('address suggestions', () => {
  const building = { lat: 30.27, lon: -97.74, country_code: 'us', state_code: 'TX', city: 'Austin', postcode: '78701', street: 'Congress Avenue', housenumber: '1100', address_line1: '1100 Congress Avenue', result_type: 'building' };

  it('fills in every part of an address', () => {
    expect(toPlace(building, '1100 cong', 'address')).toEqual({
      title: '1100 Congress Avenue', detail: 'Austin, TX 78701', address: '1100 Congress Avenue', city: 'Austin', state: 'TX', postalCode: '78701', latitude: 30.27, longitude: -97.74,
    });
  });
  it('keeps the typed house number when only the street is known', () => {
    const street = { ...building, housenumber: undefined, result_type: 'street' };
    expect(toPlace(street, '1234 Congress', 'address')?.address).toBe('1234 Congress Avenue');
    expect(toPlace(street, 'Congress', 'address')?.address).toBe('Congress Avenue');
  });
  it('shows a place by name but saves its street address', () => {
    expect(toPlace({ ...building, name: 'Texas Capitol', result_type: 'amenity' }, 'texas cap', 'address')).toMatchObject({
      title: 'Texas Capitol', detail: '1100 Congress Avenue, Austin, TX 78701', address: '1100 Congress Avenue',
    });
  });
  it('returns cities without an address, and skips places outside the state list', () => {
    expect(toPlace({ ...building, result_type: 'city' }, 'aus', 'city')).toMatchObject({ title: 'Austin, TX', address: '', postalCode: '' });
    expect(toPlace({ ...building, state_code: 'GU' }, 'aus', 'address')).toBeNull();
    expect(toPlace({ ...building, state_code: undefined, country_code: 'pr', city: 'Ponce' }, 'ponce', 'city')?.state).toBe('PR');
  });
  it('asks for US results only and drops duplicates', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ results: [building, building] }), { status: 200 })));
    expect(await suggest(' 1100 Congress ', 'address', undefined, fetchMock as unknown as typeof fetch)).toHaveLength(1);
    const url = new URL((fetchMock.mock.calls[0] as unknown as [string])[0]);
    expect(url.searchParams.get('text')).toBe('1100 Congress');
    expect(url.searchParams.get('filter')).toBe('countrycode:us,pr');
  });
  it('uses the exact location only while the form still matches', () => {
    const p = toPlace(building, '', 'address')!;
    const form = { address: '1100 Congress Avenue', city: 'Austin', state: 'TX', postalCode: '78701' };
    expect(stillMatches(p, form)).toBe(true);
    expect(stillMatches(p, { ...form, address: '1200 Congress Avenue' })).toBe(false);
    expect(stillMatches({ ...p, city: '' }, { ...form, city: 'Typed In' })).toBe(true);
    expect(stillMatches(toPlace(building, '', 'city')!, form)).toBe(false);
  });
});

describe('people helpers', () => {
  it('builds initials', () => {
    expect(initials({ full_name: 'Jane Q Public', email: 'x@y.z' })).toBe('JP');
    expect(initials({ full_name: '', email: 'sam@y.z' })).toBe('SA');
  });
  const person = (first_name: string, last_name: string) =>
    ({ first_name, last_name, full_name: `${first_name} ${last_name}`.trim(), email: 'x@y.z' }) as Profile;
  it('shows names as last, first', () => {
    expect(lastFirstName(person('Maria', 'Garcia Lopez'))).toBe('Garcia Lopez, Maria');
    expect(lastFirstName(person('Cher', ''))).toBe('Cher');
    expect(lastFirstName(person('', ''))).toBe('x@y.z');
    expect(lastFirstName(undefined)).toBe('Unknown');
  });
  it('sorts by last name, then first', () => {
    const sorted = [person('Adam', 'Zorn'), person('Zoe', 'Smith'), person('Al', 'Smithson'), person('Bob', 'Smith'), person('Yan', 'Abel')].sort(byLastName);
    expect(sorted.map((x) => x.full_name)).toEqual(['Yan Abel', 'Bob Smith', 'Zoe Smith', 'Al Smithson', 'Adam Zorn']);
  });
  it('sorts trips by name or by start date, using the other to break ties', () => {
    const people = new Map([['z', person('Adam', 'Zorn')], ['a', person('Yan', 'Abel')]]);
    const trips = [['gone', '2027-01-01'], ['z', '2027-01-05'], ['a', '2027-01-09'], ['z', '2027-01-02'], ['a', '2027-01-05']].map(([user_id, start_date]) => ({ user_id, start_date }));
    const order = (by: 'name' | 'date') => sortTrips(trips, people, by).map((t) => t.user_id + t.start_date.slice(-1)).join(' ');
    expect(order('name')).toBe('a5 a9 z2 z5 gone1');
    expect(order('date')).toBe('gone1 z2 a5 z5 a9');
    expect(trips[0].user_id).toBe('gone');
  });
  it('shows default locations only for people without a trip, by last name', () => {
    const people = new Map([['z', person('Adam', 'Zorn')], ['a', person('Yan', 'Abel')], ['m', person('Bo', 'Moss')]]);
    const at = (user_id: string) => ({ user_id, kind: 'home', city: 'Trenton', state: 'NJ' }) as DefaultLocation;
    const ids = (trips: { user_id: string }[]) => notTraveling([at('z'), at('m'), at('a'), at('gone')], trips, people).map((l) => l.user_id);
    expect(ids([])).toEqual(['a', 'm', 'z']);
    expect(ids([{ user_id: 'm' }])).toEqual(['a', 'z']);
  });
  it('filters trips to the ticked people, or everyone when no one is ticked', () => {
    const trips = ['a', 'b', 'c', 'a'].map((user_id) => ({ user_id }));
    expect(tripsForPeople(trips, [])).toHaveLength(4);
    expect(tripsForPeople(trips, ['a', 'c']).map((t) => t.user_id)).toEqual(['a', 'c', 'a']);
    expect(tripsForPeople(trips, ['nobody'])).toEqual([]);
  });
  it('gives each person a stable color', () => {
    expect(colorFor('abc')).toBe(colorFor('abc'));
  });
});
