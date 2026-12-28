import { afterEach, describe, expect, it, vi } from 'vitest';
import { findCity, locate } from '../../supabase/functions/_shared/geo';
import { PLACE_DATA } from '../../supabase/functions/_shared/placeData';
import { US_STATES } from './states';

const office = { address: '186 Robin Rd', city: 'Newtown', state: 'PA', postal_code: '18940' };
const near = (city: string, state: string, lat: number, lon: number) => {
  const s = findCity(city, state);
  expect(s, `${city}, ${state}`).not.toBeNull();
  expect(Math.hypot(s!.latitude - lat, s!.longitude - lon), `${city}, ${state}`).toBeLessThan(0.25);
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('built-in place list', () => {
  it('covers every state the app offers', () => {
    expect(Object.keys(PLACE_DATA).sort()).toEqual(US_STATES.map((s) => s.code).sort());
  });
  it('finds cities, however they are spelled', () => {
    near('Tucson', 'AZ', 32.22, -110.97);
    near('Newtown', 'PA', 40.23, -74.93);
    near('St. Petersburg', 'FL', 27.77, -82.65);
    near('Saint Petersburg', 'FL', 27.77, -82.65);
    near('NASHVILLE', 'TN', 36.16, -86.78);
    near('Louisville', 'KY', 38.22, -85.74);
    near('Lexington', 'KY', 38.04, -84.5);
    near('Indianapolis', 'IN', 39.77, -86.15);
    near('Honolulu', 'HI', 21.31, -157.85);
    near('Boise', 'ID', 43.6, -116.2);
    near('Oklahoma City', 'OK', 35.47, -97.51);
    near('New York', 'NY', 40.71, -74.0);
    near('New York City', 'NY', 40.71, -74.0);
    near('Brooklyn', 'NY', 40.65, -73.95);
    near('Washington', 'DC', 38.9, -77.03);
    near('San Juan', 'PR', 18.42, -66.06);
    near('Winston-Salem', 'NC', 36.1, -80.26);
    near('Ypsilanti', 'MI', 42.24, -83.62);
    near('New Orleans', 'LA', 29.97, -90.05);
  });
  it('does not guess', () => {
    expect(findCity('Zzqqville', 'AZ')).toBeNull();
    expect(findCity('Tucson', 'PA')).toBeNull();
    expect(findCity('', 'AZ')).toBeNull();
    expect(findCity('Tucson~', 'constructor')).toBeNull();
  });
});

describe('locating an imported trip', () => {
  const answer = (body: unknown, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));
  it('asks no outside service for a city', async () => {
    answer({});
    expect(await locate({ ...office, address: null })).toEqual(findCity('Newtown', 'PA'));
    expect(fetch).not.toHaveBeenCalled();
  });
  it('uses the exact address when it can, otherwise the city', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    answer({ result: { addressMatches: [{ coordinates: { x: -74.99, y: 40.27 }, addressComponents: { state: 'PA' } }] } });
    expect(await locate(office)).toEqual({ latitude: 40.27, longitude: -74.99 });
    answer({ result: { addressMatches: [{ coordinates: { x: 1, y: 2 }, addressComponents: { state: 'CT' } }] } });
    expect(await locate(office)).toEqual(findCity('Newtown', 'PA'));
    answer('no', 403);
    expect(await locate(office)).toEqual(findCity('Newtown', 'PA'));
  });
  it('asks for help with an unknown place', async () => {
    expect(await locate({ address: null, city: 'Zzqqville', state: 'AZ', postal_code: null })).toBe('not found');
  });
});
