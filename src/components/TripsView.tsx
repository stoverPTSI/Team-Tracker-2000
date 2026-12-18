import { useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { formatRange, todayISO } from '../lib/dates';
import { colorFor, displayName, type Profile, type Trip } from '../lib/types';
import { TripForm } from './TripForm';

interface Props {
  me: Profile;
  trips: Trip[];
  people: Map<string, Profile>;
  onChanged: () => void;
}

export function TripsView({ me, trips, people, onChanged }: Props) {
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [editing, setEditing] = useState<Trip | null | 'new'>(null);
  const [error, setError] = useState<string | null>(null);
  const today = todayISO();
  const canSeeOthers = me.role !== 'user';
  const canEdit = (t: Trip) => me.role === 'admin' || t.user_id === me.id;

  const shown = useMemo(() => (scope === 'mine' ? trips.filter((t) => t.user_id === me.id) : trips), [scope, trips, me.id]);
  const upcoming = shown.filter((t) => t.end_date >= today).sort((a, b) => a.start_date.localeCompare(b.start_date));
  const past = shown.filter((t) => t.end_date < today).sort((a, b) => b.start_date.localeCompare(a.start_date));

  async function remove(t: Trip) {
    if (!window.confirm(`Delete the trip to ${t.city}, ${t.state} (${formatRange(t.start_date, t.end_date)})?`)) return;
    const { error } = await supabase.from('trips').delete().eq('id', t.id);
    if (error) setError(error.message);
    else onChanged();
  }

  const table = (rows: Trip[]) => (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {scope === 'all' && <th>Employee</th>}
            <th>Event</th>
            <th>Location</th>
            <th>Dates</th>
            <th><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id}>
              {scope === 'all' && (
                <td><i className="dot" style={{ background: colorFor(t.user_id) }} aria-hidden="true" /> {displayName(people.get(t.user_id))}</td>
              )}
              <td>{t.event_name || <span className="muted">—</span>}{t.notes && <div className="muted small">{t.notes}</div>}</td>
              <td>{t.address && <div>{t.address}</div>}{t.city}, {t.state} {t.postal_code ?? ''}</td>
              <td className="nowrap">{formatRange(t.start_date, t.end_date)}</td>
              <td className="actions">
                {canEdit(t) ? (
                  <>
                    <button className="btn btn-secondary btn-sm" onClick={() => setEditing(t)}>Edit</button>
                    <button className="btn btn-danger-ghost btn-sm" onClick={() => remove(t)}>Delete</button>
                  </>
                ) : (
                  <span className="muted small">View only</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <section>
      <div className="page-head">
        <div>
          <div className="overline">Travel</div>
          <h1>{scope === 'mine' ? 'My trips' : me.role === 'admin' ? 'All trips' : 'My team’s trips'}</h1>
        </div>
        <div className="page-actions">
          {canSeeOthers && (
            <div className="segmented" role="group" aria-label="Whose trips">
              <button className={scope === 'mine' ? 'on' : ''} aria-pressed={scope === 'mine'} onClick={() => setScope('mine')}>Mine</button>
              <button className={scope === 'all' ? 'on' : ''} aria-pressed={scope === 'all'} onClick={() => setScope('all')}>{me.role === 'admin' ? 'Everyone' : 'Me + team'}</button>
            </div>
          )}
          <button className="btn btn-accent" onClick={() => setEditing('new')}>+ Add trip</button>
        </div>
      </div>
      {error && <div className="alert alert-error" role="alert">{error}</div>}

      <div className="card">
        <h2 className="card-title">Current &amp; upcoming</h2>
        {upcoming.length ? table(upcoming) : <p className="muted">No upcoming trips. Use <b>Add trip</b> to enter one.</p>}
      </div>

      {past.length > 0 && (
        <details className="card">
          <summary className="card-title">Past trips ({past.length})</summary>
          {table(past)}
        </details>
      )}

      {editing && (
        <TripForm
          me={me}
          profiles={[...people.values()]}
          allTrips={trips}
          existing={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChanged();
          }}
        />
      )}
    </section>
  );
}
