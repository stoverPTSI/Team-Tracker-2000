import { stateName } from './states';

export interface GeocodeInput {
  address?: string | null;
  city: string;
  state: string; // two-letter code
  postalCode?: string | null;
}

export interface GeocodeResult {
  latitude: number;
  longitude: number;
  label: string;
  precision: 'address' | 'city';
}

/**
 * Turns a US location into coordinates using OpenStreetMap's Nominatim service.
 * Used when no suggestion was picked (see suggest.ts): one lookup per saved trip, no type-ahead, which keeps within Nominatim's usage policy.
 * Tries the full street address first, then falls back to city + state.
 */
export async function geocode(input: GeocodeInput, fetchImpl: typeof fetch = fetch): Promise<GeocodeResult> {
  const attempts: { params: Record<string, string>; precision: GeocodeResult['precision'] }[] = [];
  const base = { city: input.city.trim(), state: stateName(input.state) };
  if (input.address?.trim()) {
    attempts.push({
      params: { ...base, street: input.address.trim(), ...(input.postalCode ? { postalcode: input.postalCode } : {}) },
      precision: 'address',
    });
  }
  attempts.push({ params: base, precision: 'city' });

  for (const attempt of attempts) {
    const qs = new URLSearchParams({ format: 'jsonv2', countrycodes: 'us', limit: '1', ...attempt.params });
    const res = await fetchImpl(`https://nominatim.openstreetmap.org/search?${qs}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`Location lookup failed (HTTP ${res.status}). Try again in a moment.`);
    const results = (await res.json()) as { lat: string; lon: string; display_name: string }[];
    if (results.length > 0) {
      return {
        latitude: Number(results[0].lat),
        longitude: Number(results[0].lon),
        label: results[0].display_name,
        precision: attempt.precision,
      };
    }
  }
  throw new Error(`Couldn't find "${input.city}, ${input.state}" on the map. Check the city spelling and state.`);
}
