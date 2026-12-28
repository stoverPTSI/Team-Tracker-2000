// Finds imported trips on the map. Cities come from a built-in list (US Census Bureau), because the free
// map services refuse requests from this server. Street addresses use the Census geocoder when it answers.
import { PLACE_DATA } from './placeData.ts';
import { placeKey } from './placeName.ts';

interface Spot { latitude: number; longitude: number }
interface Place { address: string | null; city: string; state: string; postal_code: string | null }

export function findCity(city: string, state: string): Spot | null {
  const key = placeKey(city);
  if (!key || !Object.hasOwn(PLACE_DATA, state)) return null;
  const data = `|${PLACE_DATA[state]}|`;
  let at = data.indexOf(`|${key}~`);
  if (at < 0) at = data.indexOf(`|${key.replace(/ city$/, '')}~`); // "New York City"
  if (at < 0) return null;
  const [, latitude, longitude] = data.slice(at + 1, data.indexOf('|', at + 1)).split('~');
  return { latitude: Number(latitude), longitude: Number(longitude) };
}

/** Null when the address isn't found or the geocoder can't answer. The address itself is never logged. */
async function findAddress(p: Place): Promise<Spot | null> {
  const address = `${p.address}, ${p.city}, ${p.state} ${p.postal_code ?? ''}`.trim();
  try {
    const res = await fetch(`https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?${new URLSearchParams({ address, benchmark: 'Public_AR_Current', format: 'json' })}`,
      { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`answered ${res.status}`);
    }
    const data = await res.json();
    const hit = data.result?.addressMatches?.find((m: { addressComponents?: { state?: string } }) => m.addressComponents?.state === p.state);
    const spot = { latitude: Number(hit?.coordinates?.y), longitude: Number(hit?.coordinates?.x) };
    return Number.isFinite(spot.latitude) && Number.isFinite(spot.longitude) ? spot : null;
  } catch (e) {
    console.error(`address lookup: ${(e as Error).name} ${(e as Error).message}`.slice(0, 80));
    return null;
  }
}

/** The exact address if possible, otherwise the city. 'not found' means a person should check the place. */
export async function locate(p: Place): Promise<Spot | 'not found'> {
  return (p.address && (await findAddress(p))) || findCity(p.city, p.state) || 'not found';
}
