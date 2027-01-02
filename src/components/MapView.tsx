import { useMemo, useState } from 'react';
import { addDaysISO, formatDate, formatRange, todayISO, tripsInWindow } from '../lib/dates';
import { ADDRESS_LABELS, colorFor, everyoneLabel, lastFirstName, notTraveling, sortTrips, tripsForPeople, type DefaultLocation, type Person, type Profile, type Trip, type TripSort } from '../lib/types';
import { PeoplePicker } from './PeoplePicker';
import { locationPinId, TripMap } from './TripMap';

interface Props {
  me: Profile;
  trips: Trip[];
  people: Map<string, Person>;
  locations: DefaultLocation[];
}

export function MapView({ me, trips, people, locations }: Props) {
  const today = todayISO();
  const [mode, setMode] = useState<'day' | 'range'>('range');
  const [day, setDay] = useState(today);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(addDaysISO(today, 30));
  const [selected, setSelected] = useState<string[]>([]); // empty = everyone
  const [sortBy, setSortBy] = useState<TripSort>('name');
  const [focus, setFocus] = useState<string | null>(null);

  const windowFrom = mode === 'day' ? day : from;
  const windowTo = mode === 'day' ? day : to < from ? from : to;

  // The map gets the unsorted trips, so changing the sort doesn't redraw it and lose the user's zoom.
  const visible = useMemo(() => tripsForPeople(tripsInWindow(trips, windowFrom, windowTo), selected), [trips, windowFrom, windowTo, selected]);
  const listed = useMemo(() => sortTrips(visible, people, sortBy), [visible, people, sortBy]);

  const idle = useMemo(() => tripsForPeople(notTraveling(locations, visible, people), selected), [locations, visible, people, selected]);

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
        {people.size > 1 && (
          <PeoplePicker label="People" allLabel={everyoneLabel(me.role, trips)} me={me} people={people} selected={selected} onChange={setSelected} />
        )}
      </div>

      <div className="map-layout">
        <div className="card map-card">
          <TripMap trips={visible} listed={listed} idle={idle} people={people} focusTripId={focus} />
        </div>
        <aside className="card list-card" aria-live="polite">
          <div className="overline">{windowLabel}</div>
          <h2 className="list-title">
            {travelers} {travelers === 1 ? 'person' : 'people'} traveling
          </h2>
          {visible.length > 1 && (
            <fieldset className="sort-by">
              <legend>Sort by</legend>
              <label className="radio"><input type="radio" name="trip-sort" checked={sortBy === 'name'} onChange={() => setSortBy('name')} /> Name</label>
              <label className="radio"><input type="radio" name="trip-sort" checked={sortBy === 'date'} onChange={() => setSortBy('date')} /> Start date</label>
            </fieldset>
          )}
          {visible.length === 0 ? (
            <p className="muted">No trips in this window.</p>
          ) : (
            <ul className="trip-list">
              {listed.map((t) => (
                <li key={t.id}>
                  <button className="trip-row" onClick={() => setFocus(t.id === focus ? null : t.id)} aria-pressed={focus === t.id}>
                    <i className="dot" style={{ background: colorFor(t.user_id) }} aria-hidden="true" />
                    <span className="trip-row-main">
                      <span className="trip-row-name">{lastFirstName(people.get(t.user_id))}</span>
                      <span className="trip-row-sub">{t.event_name ? `${t.event_name} · ` : ''}{t.city}, {t.state}</span>
                      <span className="trip-row-dates">{formatRange(t.start_date, t.end_date)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {idle.length > 0 && (
            <>
              <h3 className="idle-title">{idle.length} not traveling</h3>
              <ul className="trip-list">
                {idle.map((l) => {
                  const id = locationPinId(l);
                  return (
                    <li key={id}>
                      <button className="trip-row" onClick={() => setFocus(id === focus ? null : id)} aria-pressed={focus === id}>
                        <i className="dot dot-idle" style={{ borderColor: colorFor(l.user_id) }} aria-hidden="true" />
                        <span className="trip-row-main">
                          <span className="trip-row-name">{lastFirstName(people.get(l.user_id))}</span>
                          <span className="trip-row-sub">{ADDRESS_LABELS[l.kind]} · {l.city}, {l.state}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
