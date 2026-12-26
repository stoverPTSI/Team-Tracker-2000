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
}

export const ROLE_LABELS: Record<Role, string> = {
  user: 'User',
  supervisor: 'Supervisor',
  admin: 'Admin',
};

export function displayName(p: Pick<Profile, 'full_name' | 'email'> | undefined): string {
  if (!p) return 'Unknown';
  return p.full_name.trim() || p.email;
}

/** "Public, Jane". Falls back to whatever name (or email) we have if either part is missing. */
export function lastFirstName(p: Pick<Profile, 'first_name' | 'last_name' | 'full_name' | 'email'> | undefined): string {
  return p?.first_name && p.last_name ? `${p.last_name}, ${p.first_name}` : displayName(p);
}

export function byLastName(a: Profile, b: Profile): number {
  return (a.last_name || displayName(a)).localeCompare(b.last_name || displayName(b)) || a.first_name.localeCompare(b.first_name);
}

export function initials(p: Pick<Profile, 'full_name' | 'email'> | undefined): string {
  if (!p) return '?';
  const parts = p.full_name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return p.email.slice(0, 2).toUpperCase();
}

/** Trips belonging to the ticked people. No one ticked means everyone. */
export function tripsForPeople<T extends Pick<Trip, 'user_id'>>(trips: T[], ids: string[]): T[] {
  return ids.length === 0 ? trips : trips.filter((t) => ids.includes(t.user_id));
}

const PIN_COLORS = ['#142D59', '#E39124', '#2B6CB0', '#2E7D4F', '#A16515', '#1E4080', '#C53030', '#6B46C1', '#2C7A7B', '#5A6478'];

/** Stable color per person, so the same employee keeps the same pin color. */
export function colorFor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PIN_COLORS[h % PIN_COLORS.length];
}
