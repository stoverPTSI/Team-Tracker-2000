import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { callFunction, supabase } from '../lib/supabase';
import { formatRange, todayISO } from '../lib/dates';
import { geocode } from '../lib/geocode';
import { US_STATES } from '../lib/states';
import type { Profile, Trip } from '../lib/types';

interface CalendarStatus {
  connected: boolean;
  address: string | null;
  last_synced_at: string | null;
  last_error: string | null;
}

interface CalendarItem {
  uid: string;
  name: string;
  place: string;
  city: string | null;
  state: string | null;
  address: string | null;
  postal_code: string | null;
  start_date: string;
  end_date: string;
  status: 'new' | 'added' | 'skipped';
  reason: 'place' | 'not_found' | 'duplicate' | 'repeats' | 'moved' | null;
  trip_id: string | null;
}

const checkedAt = (iso: string) => new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

const WHY: Record<string, string> = {
  place: 'Outlook has no clear US city for this event. Enter one to add it.',
  not_found: "Couldn't find this place on the map. Check the city and state.",
  duplicate: 'This looks like a trip you already have, so it wasn’t added again.',
  repeats: "Repeating events can't be added. Send a separate event for each trip.",
};

/** Explains how to send Outlook events to Team Tracker, and lists any that need the person's help. */
export function CalendarPanel({ me, myTrips, onChanged }: { me: Profile; myTrips: Trip[]; onChanged: () => void }) {
  const [status, setStatus] = useState<CalendarStatus | null>(null);
  const [items, setItems] = useState<CalendarItem[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [s, i] = await Promise.all([supabase.rpc('calendar_status').single(), supabase.from('calendar_items').select('*').order('start_date')]);
    if (s.error || i.error) {
      setError("Couldn't load your Outlook events. Refresh the page to try again.");
      return;
    }
    setStatus(s.data as CalendarStatus);
    setItems(i.data as CalendarItem[]);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function run(name: string, work: () => Promise<void>) {
    setBusy(name);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    }
    await load();
    onChanged();
    setBusy(null);
  }

  const add = (item: CalendarItem, city: string, state: string) =>
    run(item.uid, async () => {
      const same = city === item.city && state === item.state;
      const spot = await geocode({ address: same ? item.address : null, city, state, postalCode: same ? item.postal_code : null });
      const { error } = await supabase.rpc('calendar_add', { p_uid: item.uid, p_city: city, p_state: state, p_latitude: spot.latitude, p_longitude: spot.longitude });
      if (error) throw new Error(error.message);
    });

  const dismiss = (item: CalendarItem) =>
    run(item.uid, async () => {
      const { error } = await supabase.rpc('calendar_dismiss', { p_uid: item.uid });
      if (error) throw new Error(error.message);
    });

  const alert = error && <div className="alert alert-error" role="alert">{error}</div>;
  if (!status) return alert || null;
  if (!status.connected) return null;

  const current = items.filter((i) => i.end_date >= todayISO());
  const waiting = current.filter((i) => i.status === 'new');
  const skipped = current.filter((i) => i.status === 'skipped' || (i.status === 'added' && !i.trip_id));
  const moved = current.filter((i) => i.status === 'added' && i.trip_id && i.reason === 'moved');

  return (
    <div className="card tripit">
      <div className="tripit-head">
        <div>
          <h2 className="card-title">Add trips from Outlook</h2>
          <p className="small">
            Invite <b>{status.address}</b> to your travel event, with the city and state as the location. The trip is added here within about 15 minutes, and follows any changes or cancellation.
          </p>
          <p className="muted small">
            Send it from {me.email}, the address you sign in with. {status.last_synced_at && `Last checked ${checkedAt(status.last_synced_at)}.`}
          </p>
        </div>
        <button className="btn btn-secondary btn-sm" disabled={busy !== null} onClick={() => run('sync', () => callFunction('calendar-sync', { action: 'sync' }))}>
          {busy === 'sync' ? 'Checking…' : 'Check now'}
        </button>
      </div>
      {alert || (status.last_error && <div className="alert alert-warning" role="alert">{status.last_error}</div>)}
      {moved.map((i) => {
        const trip = myTrips.find((t) => t.id === i.trip_id);
        return (
          <div key={i.uid} className="alert alert-warning tripit-notice">
            <span>
              The location of <b>{i.name}</b> changed in Outlook to “{i.place || 'nothing'}”, which couldn't be placed on the map. {trip && `It still shows ${trip.city}, ${trip.state} here. `}Edit the trip if that's wrong.
            </span>
            <button className="btn btn-secondary btn-sm" disabled={busy !== null} onClick={() => dismiss(i)}>OK</button>
          </div>
        );
      })}
      {waiting.length > 0 && (
        <>
          <h3 className="small tripit-sub">Needs your help</h3>
          <ul className="tripit-list">
            {waiting.map((i) => <Row key={i.uid} item={i} busy={busy} onAdd={add} onSkip={dismiss} />)}
          </ul>
        </>
      )}
      {skipped.length > 0 && (
        <details>
          <summary className="small">Skipped ({skipped.length})</summary>
          <ul className="tripit-list">{skipped.map((i) => <Row key={i.uid} item={i} busy={busy} onAdd={add} />)}</ul>
        </details>
      )}
    </div>
  );
}

interface RowProps {
  item: CalendarItem;
  busy: string | null;
  onAdd: (item: CalendarItem, city: string, state: string) => void;
  onSkip?: (item: CalendarItem) => void;
}

function Row({ item, busy, onAdd, onSkip }: RowProps) {
  const [city, setCity] = useState(item.city ?? '');
  const [state, setState] = useState(item.state ?? '');
  const askPlace = item.reason === 'place' || item.reason === 'not_found' || !item.city;
  const why = item.status === 'new' && item.reason && WHY[item.reason];

  function submit(e: FormEvent) {
    e.preventDefault();
    onAdd(item, city.trim(), state);
  }

  return (
    <li>
      <div>
        <b>{item.name}</b>
        <div className="small">{item.place || 'No location'} · {formatRange(item.start_date, item.end_date)}</div>
        <div className="muted small">{why || (item.status === 'new' ? 'Waiting for the map lookup. It will be tried again at the next check.' : '')}</div>
      </div>
      <form className="tripit-buttons" onSubmit={submit}>
        {item.reason !== 'repeats' && askPlace && (
          <>
            <input aria-label={`City for ${item.name}`} placeholder="City" value={city} onChange={(e) => setCity(e.target.value)} maxLength={120} required />
            <select aria-label={`State for ${item.name}`} value={state} onChange={(e) => setState(e.target.value)} required>
              <option value="">State</option>
              {US_STATES.map((s) => <option key={s.code} value={s.code}>{s.code}</option>)}
            </select>
          </>
        )}
        {item.reason !== 'repeats' && (
          <button className="btn btn-secondary btn-sm" disabled={busy !== null} aria-label={`Add: ${item.name}`}>
            {busy === item.uid ? 'Working…' : item.reason === 'duplicate' ? 'Add anyway' : 'Add'}
          </button>
        )}
        {onSkip && <button type="button" className="btn btn-danger-ghost btn-sm" disabled={busy !== null} onClick={() => onSkip(item)} aria-label={`Skip: ${item.name}`}>Skip</button>}
      </form>
    </li>
  );
}

/** Admins connect the shared Google calendar here, once for everyone. */
export function CalendarSetup() {
  const [status, setStatus] = useState<CalendarStatus | null>(null);
  const [url, setUrl] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('calendar_status').single();
    if (error) setMessage({ kind: 'error', text: "Couldn't load the team calendar settings." });
    else setStatus(data as CalendarStatus);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function connect(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const r = await callFunction<{ matched: number; unknown: number }>('calendar-sync', { action: 'connect', url });
      setUrl('');
      setOpen(false);
      setMessage({
        kind: 'success',
        text: `Connected. Current and upcoming events from people in Team Tracker: ${r.matched}.${r.unknown ? ` Ignored from other addresses: ${r.unknown}.` : ''}`,
      });
    } catch (err) {
      setMessage({ kind: 'error', text: (err as Error).message });
    }
    await load();
    setBusy(false);
  }

  async function disconnect() {
    if (!window.confirm('Disconnect the team calendar for everyone? Trips already added stay, but stop updating.')) return;
    setBusy(true);
    const { error } = await supabase.rpc('calendar_disconnect');
    setMessage(error ? { kind: 'error', text: error.message } : null);
    await load();
    setBusy(false);
  }

  if (!status) return message && <div className="alert alert-error" role="alert">{message.text}</div>;
  return (
    <div className="card tripit">
      <div className="tripit-head">
        <div>
          <h2 className="card-title">Team calendar</h2>
          <p className="muted small">
            {status.connected
              ? `${status.address} is connected. ${status.last_synced_at ? `Last checked ${checkedAt(status.last_synced_at)}.` : ''}`
              : 'Connect the team’s Google calendar so people can add trips by inviting it to their Outlook events.'}
          </p>
        </div>
        {status.connected
          ? <button className="btn btn-danger-ghost btn-sm" disabled={busy} onClick={disconnect}>Disconnect</button>
          : !open && <button className="btn btn-secondary" onClick={() => setOpen(true)}>Connect calendar</button>}
      </div>
      {message && <div className={`alert alert-${message.kind}`} role={message.kind === 'error' ? 'alert' : 'status'}>{message.text}</div>}
      {status.connected && status.last_error && !message && <div className="alert alert-warning" role="alert">{status.last_error}</div>}
      {open && !status.connected && (
        <form onSubmit={connect}>
          <ol className="small tripit-steps">
            <li>Sign in to Google Calendar on a computer as the team account.</li>
            <li>Under <b>My calendars</b>, open the calendar's <b>Settings and sharing</b>.</li>
            <li>Scroll to <b>Integrate calendar</b> and copy the <b>Secret address in iCal format</b>.</li>
            <li>Paste it here.</li>
          </ol>
          <label className="field">
            <span>Secret address</span>
            <input type="password" value={url} onChange={(e) => setUrl(e.target.value)} autoComplete="off" spellCheck={false} maxLength={500} required autoFocus />
          </label>
          <p className="muted small">Treat this address like a password. Team Tracker never shows it again.</p>
          <div className="tripit-buttons">
            <button className="btn btn-primary" disabled={busy}>{busy ? 'Connecting…' : 'Connect'}</button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setOpen(false); setUrl(''); setMessage(null); }}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}
