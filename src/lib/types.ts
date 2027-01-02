export type Role = 'user' | 'supervisor' | 'admin';

export interface Profile {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  full_name: string; // "First Last", kept in sync by the database
  role: Role;
  supervisor_id: string | null;
  created_at: string;
}

/** What everyone may know about a teammate: just a name. */
export type Person = Pick<Profile, 'id' | 'first_name' | 'last_name' | 'full_name'> & { email?: string };

/** Who a trip is shared with, besides the owner's supervisor and admins, who always see it. */
export interface Sharing {
  everyone: boolean;
  ids: string[];
}

export interface Trip {
  id: string;
  user_id: string;
  event_name: string | null;
  address: string | null;
  city: string;
  state: string;
  postal_code: string | null;
  latitude: number;
  longitude: number;
  start_date: string; // YYYY-MM-DD
  end_date: string; // YYYY-MM-DD
  notes: string | null;
  created_at: string;
  updated_at: string;
  share_all: boolean;
  trip_shares: { user_id: string }[];
  from_calendar: boolean; // came from an Outlook event sent to the team calendar
  /** True when a teammate shared this trip with the viewer. It then has no address or notes. */
  from_teammate?: boolean;
}

export type AddressKind = 'home' | 'office';
export const ADDRESS_LABELS: Record<AddressKind, string> = { home: 'Home', office: 'Office' };

/** A full address. Only the person and admins can read these. */
export interface SavedAddress {
  user_id: string;
  kind: AddressKind;
  address: string | null;
  city: string;
  state: string;
  postal_code: string | null;
  latitude: number;
  longitude: number;
  is_default: boolean;
}

/** Where to show someone who has no trip. A home comes without its street address and with a rough pin. */
export type DefaultLocation = Pick<SavedAddress, 'user_id' | 'kind' | 'address' | 'city' | 'state' | 'latitude' | 'longitude'>;

export const ROLE_LABELS: Record<Role, string> = {
  user: 'User',
  supervisor: 'Supervisor',
  admin: 'Admin',
};

export function displayName(p: Pick<Person, 'full_name' | 'email'> | undefined): string {
  if (!p) return 'Unknown';
  return p.full_name.trim() || p.email || 'Unknown';
}

/** "Public, Jane". Falls back to whatever name (or email) we have if either part is missing. */
export function lastFirstName(p: Pick<Person, 'first_name' | 'last_name' | 'full_name' | 'email'> | undefined): string {
  return p?.first_name && p.last_name ? `${p.last_name}, ${p.first_name}` : displayName(p);
}

export function byLastName(a: Person, b: Person): number {
  return (a.last_name || displayName(a)).localeCompare(b.last_name || displayName(b)) || a.first_name.localeCompare(b.first_name);
}

export function initials(p: Pick<Person, 'full_name' | 'email'> | undefined): string {
  if (!p) return '?';
  const parts = p.full_name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (p.email || '?').slice(0, 2).toUpperCase();
}

/** Trips belonging to the ticked people. No one ticked means everyone. */
export function tripsForPeople<T extends Pick<Trip, 'user_id'>>(trips: T[], ids: string[]): T[] {
  return ids.length === 0 ? trips : trips.filter((t) => ids.includes(t.user_id));
}

/** Default locations of the people who have none of these trips, by last name. */
export function notTraveling(locations: DefaultLocation[], trips: Pick<Trip, 'user_id'>[], people: Map<string, Person>): DefaultLocation[] {
  const away = new Set(trips.map((t) => t.user_id));
  return locations
    .filter((l) => !away.has(l.user_id) && people.has(l.user_id))
    .sort((a, b) => byLastName(people.get(a.user_id)!, people.get(b.user_id)!));
}

export type TripSort = 'name' | 'date';

/** By last name (each person's trips in date order), or by start date (same-day trips in name order). */
export function sortTrips<T extends Pick<Trip, 'user_id' | 'start_date'>>(trips: T[], people: Map<string, Person>, by: TripSort): T[] {
  const byDate = (a: T, b: T) => a.start_date.localeCompare(b.start_date);
  const byName = (a: T, b: T) => {
    const [p, q] = [people.get(a.user_id), people.get(b.user_id)];
    return p && q ? byLastName(p, q) : Number(!p) - Number(!q);
  };
  return [...trips].sort((a, b) => (by === 'date' ? byDate(a, b) || byName(a, b) : byName(a, b) || byDate(a, b)));
}

/** What to call "all the trips this person can see". */
export function everyoneLabel(role: Role, trips: Trip[]): string {
  if (role === 'admin') return 'Everyone';
  return role === 'supervisor' && !trips.some((t) => t.from_teammate) ? 'Me + my team' : 'Everyone I can see';
}

const PIN_COLORS = ['#142D59', '#E39124', '#2B6CB0', '#2E7D4F', '#A16515', '#1E4080', '#C53030', '#6B46C1', '#2C7A7B', '#5A6478'];

/** Stable color per person, so the same employee keeps the same pin color. */
export function colorFor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PIN_COLORS[h % PIN_COLORS.length];
}
