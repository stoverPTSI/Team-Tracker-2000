import { useMemo, useState } from 'react';
import { addDaysISO, formatDate, formatRange, todayISO, tripsInWindow } from '../lib/dates';
import { colorFor, displayName, type Profile, type Trip } from '../lib/types';
import { TripMap } from './TripMap';

interface Props {
  me: Profile;
  trips: Trip[];
  people: Map<string, Profile>;
}

export function MapView({ me, trips, people }: Props) {
  const today = todayISO();
  const [mode, setMode] = useState<'day' | 'range'>('day');
  const [day, setDay] = useState(today);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(addDaysISO(today, 6));
  const [personId, setPersonId] = useState('all');
  const [focus, setFocus] = useState<string | null>(null);

  const windowFrom = mode === 'day' ? day : from;
  const windowTo = mode === 'day' ? day : to < from ? from : to;

  const visible = useMemo(() => {
    const inWindow = tripsInWindow(trips, windowFrom, windowTo);
    const filtered = personId === 'all' ? inWindow : inWindow.filter((t) => t.user_id === personId);
    return [...filtered].sort((a, b) => displayName(people.get(a.user_id)).localeCompare(displayName(people.get(b.user_id))) || a.start_date.localeCompare(b.start_date));
  }, [trips, windowFrom, windowTo, personId, people]);

  const personOptions = useMemo(() => [...people.values()].sort((a, b) => displayName(a).localeCompare(displayName(b))), [people]);
  const travelers = new Set(visible.map((t) => t.user_id)).size;
  const windowLabel = mode === 'day' ? formatDate(day) : formatRange(windowFrom, windowTo);

  return (
    <section className="map-view">
      <div className="card filter-bar">
        <div className="segmented" role="group" aria-label="Date filter type">
          <button className={mode === 'day' ? 'on' : ''} aria-pressed={mode === 'day'} onClick={() => setMode('day')}>On a date</button>
          <button className={mode === 'range' ? 'on' : ''} aria-pressed={mode === 'range'} onClick={() => setMode('range')}>Date range</button>
        </div>
        {mode === 'day' ? (
          <label className="field inline">
            <span>Date</span>
            <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          </label>
        ) : (
          <>
            <label className="field inline">
              <span>From</span>
              <input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />
            </label>
            <label className="field inline">
              <span>To</span>
              <input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
            </label>
          </>
        )}
        <button
          className="btn btn-secondary btn-sm"
          onClick={() => {
            setMode('day');
            setDay(today);
          }}
        >
          Today
        </button>
        {personOptions.length > 1 && (
          <label className="field inline">
            <span>Person</span>
            <select value={personId} onChange={(e) => setPersonId(e.target.value)}>
              <option value="all">{me.role === 'admin' ? 'Everyone' : me.role === 'supervisor' ? 'Me + my team' : 'Me'}</option>
              {personOptions.map((p) => (
                <option key={p.id} value={p.id}>{displayName(p)}</option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="map-layout">
        <div className="card map-card">
          <TripMap trips={visible} people={people} focusTripId={focus} />
        </div>
        <aside className="card list-card" aria-live="polite">
          <div className="overline">{windowLabel}</div>
          <h2 className="list-title">
            {travelers} {travelers === 1 ? 'person' : 'people'} traveling
          </h2>
          {visible.length === 0 ? (
            <p className="muted">No trips in this window.</p>
          ) : (
            <ul className="trip-list">
              {visible.map((t) => (
                <li key={t.id}>
                  <button className="trip-row" onClick={() => setFocus(t.id === focus ? null : t.id)} aria-pressed={focus === t.id}>
                    <i className="dot" style={{ background: colorFor(t.user_id) }} aria-hidden="true" />
                    <span className="trip-row-main">
                      <span className="trip-row-name">{displayName(people.get(t.user_id))}</span>
                      <span className="trip-row-sub">{t.event_name ? `${t.event_name} · ` : ''}{t.city}, {t.state}</span>
                      <span className="trip-row-dates">{formatRange(t.start_date, t.end_date)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </section>
  );
}
