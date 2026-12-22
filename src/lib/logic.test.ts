import { describe, expect, it, vi } from 'vitest';
import { isValidEmail, isValidPassword, passwordProblems } from './password';
import { addDaysISO, formatRange, rangesOverlap, todayISO, tripsInWindow } from './dates';
import { geocode } from './geocode';
import { byLastName, colorFor, initials, lastFirstName, type Profile } from './types';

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
  it('gives each person a stable color', () => {
    expect(colorFor('abc')).toBe(colorFor('abc'));
  });
});
