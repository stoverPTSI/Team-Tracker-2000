// Looks places up on the map. Uses OpenStreetMap's Nominatim first. If that is down or refuses the
// request, uses the US Census geocoder for street addresses and Photon (OpenStreetMap data) for cities.
import { STATE_BY_NAME } from './ical.ts';

interface Spot { latitude: number; longitude: number }
interface Place { address: string | null; city: string; state: string; postal_code: string | null }

const pause = () => new Promise((r) => setTimeout(r, 1100)); // the map services allow about one lookup a second

/** Throws when the service can't answer. The place itself is never logged. */
async function get(service: string, url: string) {
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'travel-map/1.0' }, signal: AbortSignal.timeout(10_000) });
  } catch (e) {
    console.error(`map lookup: ${service} unreachable (${(e as Error).name})`);
    throw e;
  }
  if (!res.ok) {
    await res.body?.cancel();
    console.error(`map lookup: ${service} answered ${res.status}`);
    throw new Error(`${service} ${res.status}`);
  }
  return res.json();
}

function spot(latitude: unknown, longitude: unknown): Spot | null {
  const s = { latitude: Number(latitude), longitude: Number(longitude) };
  return Number.isFinite(s.latitude) && Number.isFinite(s.longitude) ? s : null;
}

async function nominatim(p: Place): Promise<Spot | null> {
  const base = { city: p.city, state: p.state };
  const tries: Record<string, string>[] = [base];
  if (p.address) tries.unshift({ ...base, street: p.address, ...(p.postal_code ? { postalcode: p.postal_code } : {}) });
  for (const params of tries) {
    if (params !== tries[0]) await pause();
    const [hit] = await get('Nominatim', `https://nominatim.openstreetmap.org/search?${new URLSearchParams({ format: 'jsonv2', countrycodes: 'us', limit: '1', ...params })}`);
    if (hit) return spot(hit.lat, hit.lon);
  }
  return null;
}

async function census(p: Place): Promise<Spot | null> {
  const address = `${p.address}, ${p.city}, ${p.state} ${p.postal_code ?? ''}`.trim();
  const data = await get('Census', `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?${new URLSearchParams({ address, benchmark: 'Public_AR_Current', format: 'json' })}`);
  const hit = data.result?.addressMatches?.find((m: { addressComponents?: { state?: string } }) => m.addressComponents?.state === p.state);
  return hit ? spot(hit.coordinates?.y, hit.coordinates?.x) : null;
}

async function photon(p: Place): Promise<Spot | null> {
  const data = await get('Photon', `https://photon.komoot.io/api/?${new URLSearchParams({ q: `${p.city}, ${p.state}`, limit: '5', lang: 'en', osm_tag: 'place' })}`);
  const hit = data.features?.find((f: { properties: { countrycode?: string; state?: string } }) =>
    ['US', 'PR'].includes(f.properties.countrycode ?? '') && (STATE_BY_NAME.get((f.properties.state ?? '').toLowerCase()) ?? f.properties.countrycode) === p.state);
  return hit ? spot(hit.geometry?.coordinates?.[1], hit.geometry?.coordinates?.[0]) : null;
}

/** 'not found' means the place doesn't exist on the map. Null means every lookup failed, so try again later. */
export async function locate(p: Place): Promise<Spot | 'not found' | null> {
  try {
    return (await nominatim(p)) ?? 'not found';
  } catch { /* try the others */ }
  if (p.address) {
    try {
      const found = await census(p);
      if (found) return found;
    } catch { /* the city is close enough */ }
  }
  try {
    return (await photon(p)) ?? 'not found';
  } catch {
    return null;
  } finally {
    await pause();
  }
}
