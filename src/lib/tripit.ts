import { findExisting } from '../../supabase/functions/_shared/match';
import type { Trip } from './types';

/** A trip found in the signed-in person's own TripIt calendar. */
export interface TripItItem {
  tripit_id: string;
  name: string;
  place: string;
  address: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  start_date: string;
  end_date: string;
  status: 'new' | 'added' | 'skipped';
  trip_id: string | null;
  missing: boolean;
}

export interface TripItStatus {
  connected: boolean;
  last_synced_at: string | null;
  last_error: string | null;
}

export interface TripItGroups {
  fresh: TripItItem[]; // waiting for Add or Skip
  existing: { item: TripItItem; trip: Trip }[]; // look like trips already typed in
  skipped: TripItItem[]; // skipped, or added and then deleted from Team Tracker
  missing: { item: TripItItem; trip: Trip }[]; // added, but no longer in TripIt
}

/** Sorts current and upcoming TripIt trips into the lists shown on the Trips screen. */
export function groupItems(items: TripItItem[], trips: Trip[], today: string): TripItGroups {
  const groups: TripItGroups = { fresh: [], existing: [], skipped: [], missing: [] };
  const imported = new Set(items.map((i) => i.trip_id));
  const byDate = items.filter((i) => i.end_date >= today).sort((a, b) => a.start_date.localeCompare(b.start_date));
  for (const item of byDate) {
    if (item.status === 'added' && item.trip_id) {
      const trip = trips.find((t) => t.id === item.trip_id);
      if (item.missing && trip) groups.missing.push({ item, trip });
    } else if (item.status !== 'new') {
      if (!item.missing) groups.skipped.push(item);
    } else {
      const trip = findExisting(item, trips, imported);
      if (trip) groups.existing.push({ item, trip });
      else groups.fresh.push(item);
    }
  }
  return groups;
}
