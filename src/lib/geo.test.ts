import { afterEach, describe, expect, it, vi } from 'vitest';
import { locate } from '../../supabase/functions/_shared/geo';

const tucson = { address: null, city: 'Tucson', state: 'AZ', postal_code: null };
const office = { address: '186 Robin Rd', city: 'Newtown', state: 'PA', postal_code: '18940' };
const photonHit = (state: string, x: number, y: number) => ({ properties: { countrycode: 'US', state }, geometry: { coordinates: [x, y] } });

/** Answers each service with a value, or an error status. */
function services(answers: Record<'nominatim' | 'census' | 'photon', unknown>) {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    const name = (['nominatim', 'census', 'photon'] as const).find((n) => url.includes(n))!;
    asked.push(name);
    const a = answers[name];
    return typeof a === 'number' ? new Response('no', { status: a }) : new Response(JSON.stringify(a));
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  return asked;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('server map lookup', () => {
  it('uses only the first service when it works', async () => {
    const asked = services({ nominatim: [{ lat: '32.2', lon: '-110.9' }], census: 500, photon: 500 });
    expect(await locate(tucson)).toEqual({ latitude: 32.2, longitude: -110.9 });
    expect(asked).toEqual(['nominatim']);
  });
  it('falls back for a city, in the right state', async () => {
    services({ nominatim: 403, census: 500, photon: { features: [photonHit('Texas', 1, 2), photonHit('Arizona', -110.9, 32.2)] } });
    expect(await locate(tucson)).toEqual({ latitude: 32.2, longitude: -110.9 });
  });
  it('falls back for an address, then to its city', async () => {
    services({ nominatim: 403, census: { result: { addressMatches: [{ coordinates: { x: -74.9, y: 40.2 }, addressComponents: { state: 'PA' } }] } }, photon: 500 });
    expect(await locate(office)).toEqual({ latitude: 40.2, longitude: -74.9 });
    services({ nominatim: 403, census: { result: { addressMatches: [] } }, photon: { features: [photonHit('Pennsylvania', -74.8, 40.1)] } });
    expect(await locate(office)).toEqual({ latitude: 40.1, longitude: -74.8 });
  });
  it('tells "no such place" from "try again later"', async () => {
    services({ nominatim: 403, census: 500, photon: { features: [] } });
    expect(await locate(tucson)).toBe('not found');
    services({ nominatim: 403, census: 500, photon: 429 });
    expect(await locate(tucson)).toBeNull();
  });
});
