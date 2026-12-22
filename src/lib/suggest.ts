import { US_STATES } from './states';

/** A place picked from the suggestion list, ready to fill in the trip form. */
export interface Place {
  title: string;
  detail: string;
  address: string; // blank for a city
  city: string;
  state: string; // two-letter code
  postalCode: string;
  latitude: number;
  longitude: number;
}

export type SuggestKind = 'address' | 'city';

// Public by design: the key is limited to this site's address in the Geoapify dashboard.
const apiKey = (import.meta.env.VITE_GEOAPIFY_KEY as string | undefined)?.trim() ?? '';

/** Without a key the form still works; it just doesn't offer suggestions. */
export const suggestionsEnabled = apiKey !== '';

export const MIN_CHARS = 3;

interface GeoapifyResult {
  lat: number;
  lon: number;
  country_code?: string;
  state_code?: string;
  city?: string;
  postcode?: string;
  street?: string;
  housenumber?: string;
  name?: string;
  address_line1?: string;
  address_line2?: string;
  result_type?: string;
}

const AREA_TYPES = ['suburb', 'district', 'postcode', 'city', 'county', 'state', 'country'];

export function toPlace(r: GeoapifyResult, typed: string, kind: SuggestKind): Place | null {
  const state = r.country_code === 'pr' ? 'PR' : (r.state_code ?? '').toUpperCase();
  if (!US_STATES.some((s) => s.code === state)) return null;
  const at = { state, latitude: r.lat, longitude: r.lon };
  const city = r.city ?? '';

  if (kind === 'city' || AREA_TYPES.includes(r.result_type ?? '')) {
    if (!city) return null;
    return { ...at, title: `${city}, ${state}`, detail: '', address: '', city, postalCode: '' };
  }

  // The map data often knows a street but not every house number: keep the number the person typed.
  const typedNumber = /^\s*(\d+[A-Za-z]?)\s+\S/.exec(typed)?.[1] ?? '';
  const number = r.housenumber ?? (r.result_type === 'street' ? typedNumber : '');
  const street = r.street ? `${number} ${r.street}`.trim() : (r.address_line1 ?? '');
  if (!street) return null;
  const postalCode = /^\d{5}(-\d{4})?$/.test(r.postcode ?? '') ? r.postcode! : '';
  const locality = [city, `${state} ${postalCode}`.trim()].filter(Boolean).join(', ');
  const named = r.name && r.name !== r.street && r.name !== street;
  return {
    ...at,
    title: named ? r.name! : street,
    detail: named && r.street ? `${street}, ${locality}` : locality,
    address: street,
    city,
    postalCode,
  };
}

/** Type-ahead suggestions from Geoapify (US and Puerto Rico only). */
export async function suggest(typed: string, kind: SuggestKind, signal?: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<Place[]> {
  const qs = new URLSearchParams({ text: typed.trim(), filter: 'countrycode:us,pr', format: 'json', limit: '6', lang: 'en', apiKey });
  if (kind === 'city') qs.set('type', 'city');
  const res = await fetchImpl(`https://api.geoapify.com/v1/geocode/autocomplete?${qs}`, { signal });
  if (!res.ok) throw new Error(`Address suggestions failed (HTTP ${res.status}).`);
  const { results = [] } = (await res.json()) as { results?: GeoapifyResult[] };
  const seen = new Set<string>();
  return results
    .map((r) => toPlace(r, typed, kind))
    .filter((p): p is Place => {
      const key = p ? `${p.title}|${p.detail}` : '';
      return p !== null && !seen.has(key) && Boolean(seen.add(key));
    });
}

/** True while the form still describes the picked place, so its exact map location can be used. */
export function stillMatches(p: Place, form: { address: string; city: string; state: string; postalCode: string }): boolean {
  return (
    p.address === form.address.trim() &&
    p.state === form.state &&
    // Rural addresses can come back without a city or ZIP; the person filling one in is fine.
    (p.city === '' || p.city === form.city.trim()) &&
    (p.postalCode === '' || p.postalCode === form.postalCode.trim())
  );
}
