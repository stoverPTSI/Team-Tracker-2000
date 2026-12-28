// Looks places up on the map (OpenStreetMap Nominatim).

/** 'not found' means the place doesn't exist on the map. Null means the lookup failed, so try again later. */
export async function locate(t: { address: string | null; city: string; state: string; postal_code: string | null }): Promise<{ latitude: number; longitude: number } | 'not found' | null> {
  const base = { city: t.city, state: t.state };
  const tries: Record<string, string>[] = [base];
  if (t.address) tries.unshift({ ...base, street: t.address, ...(t.postal_code ? { postalcode: t.postal_code } : {}) });
  for (const params of tries) {
    const qs = new URLSearchParams({ format: 'jsonv2', countrycodes: 'us', limit: '1', ...params });
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?${qs}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'travel-map/1.0' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return null;
      const [hit] = await res.json();
      if (hit) return { latitude: Number(hit.lat), longitude: Number(hit.lon) };
    } catch {
      return null;
    }
    await new Promise((r) => setTimeout(r, 1100)); // the map service allows one lookup a second
  }
  return 'not found';
}
