import { useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { formatRange, todayISO } from '../lib/dates';
import { colorFor, everyoneLabel, lastFirstName, tripsForPeople, type Person, type Profile, type Trip } from '../lib/types';
import { PeoplePicker, sharingSummary } from './PeoplePicker';
import { TripForm } from './TripForm';
import { TripItPanel } from './TripItPanel';
import { CalendarPanel } from './CalendarPanel';

interface Props {
  me: Profile;
  trips: Trip[];
  people: Map<string, Person>;
  profiles: Profile[];
  directory: Person[];
  onChanged: () => void;
}

export function TripsView({ me, trips, people, profiles, directory, onChanged }: Props) {
  const [selected, setSelected] = useState<string[]>([me.id]); // empty = everyone
  const [editing, setEditing] = useState<Trip | null | 'new'>(null);
  const [error, setError] = useState<string | null>(null);
  const today = todayISO();
  const canEdit = (t: Trip) => me.role === 'admin' || t.user_id === me.id;

  const onlyMe = selected.length === 1 && selected[0] === me.id;
  const heading =
    onlyMe ? 'My trips'
    : selected.length > 0 ? 'Selected trips'
    : me.role === 'admin' ? 'All trips' : everyoneLabel(me.role, trips) === 'Me + my team' ? 'My team’s trips' : 'All trips I can see';

  const shown = useMemo(() => tripsForPeople(trips, selected), [trips, selected]);
  const upcoming = shown.filter((t) => t.end_date >= today).sort((a, b) => a.start_date.localeCompare(b.start_date));
  const past = shown.filter((t) => t.end_date < today).sort((a, b) => b.start_date.localeCompare(a.start_date));

  const sharedWithMe = trips.filter((t) => t.from_teammate && t.end_date >= today);

  async function remove(t: Trip) {
    if (!window.confirm(`Delete the trip to ${t.city}, ${t.state} (${formatRange(t.start_date, t.end_date)})?`)) return;
    const { error } = await supabase.from('trips').delete().eq('id', t.id);
    if (error) setError(error.message);
    else onChanged();
  }

  const table = (rows: Trip[], showNames = !onlyMe) => (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {showNames && <th>Employee</th>}
            <th>Event</th>
            <th>Location</th>
            <th>Dates</th>
            <th><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id}>
              {showNames && (
                <td><i className="dot" style={{ background: colorFor(t.user_id) }} aria-hidden="true" /> {lastFirstName(people.get(t.user_id))}</td>
              )}
              <td>{t.event_name || <span className="muted">—</span>}{t.notes && <div className="muted small">{t.notes}</div>}
                {t.from_calendar && <div className="muted small">From an Outlook invite</div>}
                {canEdit(t) && (t.share_all || t.trip_shares.length > 0) && (
                  <div className="muted small">Shared with {sharingSummary({ everyone: t.share_all, ids: t.trip_shares.map((s) => s.user_id) }, directory).replace('Everyone', 'everyone')}</div>
                )}</td>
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
          <h1>{heading}</h1>
        </div>
        <div className="page-actions">
          {people.size > 1 && (
            <PeoplePicker label="People" allLabel={everyoneLabel(me.role, trips)} me={me} people={people} selected={selected} onChange={setSelected} />
          )}
          <button className="btn btn-accent" onClick={() => setEditing('new')}>+ Add trip</button>
        </div>
      </div>
      {error && <div className="alert alert-error" role="alert">{error}</div>}

      {onlyMe && <CalendarPanel me={me} myTrips={shown} onChanged={onChanged} />}
      {onlyMe && <TripItPanel myTrips={shown} onChanged={onChanged} />}

      <div className="card">
        <h2 className="card-title">Current &amp; upcoming</h2>
        {upcoming.length ? table(upcoming) : <p className="muted">No upcoming trips{onlyMe ? <>. Use <b>Add trip</b> to enter one.</> : selected.length > 0 ? ' for the people you picked.' : '.'}</p>}
      </div>

      {onlyMe && sharedWithMe.length > 0 && (
        <div className="card">
          <h2 className="card-title">Shared with me</h2>
          {table(sharedWithMe, true)}
        </div>
      )}

      {past.length > 0 && (
        <details className="card">
          <summary className="card-title">Past trips ({past.length})</summary>
          {table(past)}
        </details>
      )}

      {editing && (
        <TripForm
          me={me}
          profiles={profiles}
          directory={directory}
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
