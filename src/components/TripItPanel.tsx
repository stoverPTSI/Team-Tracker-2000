import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { callFunction, supabase } from '../lib/supabase';
import { formatRange, todayISO } from '../lib/dates';
import { geocode } from '../lib/geocode';
import { groupItems, type TripItItem, type TripItStatus } from '../lib/tripit';
import type { Trip } from '../lib/types';

interface Props {
  myTrips: Trip[];
  onChanged: () => void;
}

/** Brings the signed-in person's own TripIt trips into Team Tracker. Nobody else sees this list. */
export function TripItPanel({ myTrips, onChanged }: Props) {
  const [status, setStatus] = useState<TripItStatus | null>(null);
  const [items, setItems] = useState<TripItItem[]>([]);
  const [connecting, setConnecting] = useState(false);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState<string | null>(null); // which button is working
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [s, i] = await Promise.all([supabase.rpc('tripit_status').single(), supabase.from('tripit_items').select('*')]);
    if (s.error || i.error) {
      setError("Couldn't load your TripIt trips. Refresh the page to try again.");
      return;
    }
    setStatus(s.data as TripItStatus);
    setItems(i.data as TripItItem[]);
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

  function connect(e: FormEvent) {
    e.preventDefault();
    run('connect', async () => {
      await callFunction('tripit-sync', { action: 'connect', url });
      setUrl('');
      setConnecting(false);
    });
  }

  const add = (item: TripItItem) =>
    run(item.tripit_id, async () => {
      const spot = await geocode({ address: item.address, city: item.city!, state: item.state!, postalCode: item.postal_code });
      const { error } = await supabase.rpc('tripit_add', { p_tripit_id: item.tripit_id, p_latitude: spot.latitude, p_longitude: spot.longitude });
      if (error) throw new Error(error.message);
    });

  const skip = (item: TripItItem) =>
    run(item.tripit_id, async () => {
      const { error } = await supabase.rpc('tripit_skip', { p_tripit_id: item.tripit_id });
      if (error) throw new Error(error.message);
    });

  function disconnect() {
    if (!window.confirm('Disconnect TripIt? Your link is erased. Trips you already added stay in Team Tracker but stop updating.')) return;
    run('disconnect', async () => {
      const { error } = await supabase.rpc('tripit_disconnect');
      if (error) throw new Error(error.message);
    });
  }

  const alert = error && <div className="alert alert-error" role="alert">{error}</div>;
  if (!status) return alert || null;

  if (!status.connected) {
    return (
      <div className="card tripit">
        <div className="tripit-head">
          <div>
            <h2 className="card-title">Import from TripIt</h2>
            <p className="muted small">Connect your TripIt account and pick which trips to add, instead of typing them.</p>
          </div>
          {!connecting && <button className="btn btn-secondary" onClick={() => setConnecting(true)}>Connect TripIt</button>}
        </div>
        {alert}
        {connecting && (
          <form onSubmit={connect}>
            <ol className="small tripit-steps">
              <li>On the TripIt website, click your profile icon, then <b>Settings</b> and <b>Calendar Feed</b>.</li>
              <li>Turn the calendar feed on if it's off, then copy the link.</li>
              <li>Paste it here.</li>
            </ol>
            <label className="field">
              <span>Your TripIt calendar link</span>
              <input value={url} onChange={(e) => setUrl(e.target.value)} autoComplete="off" spellCheck={false} maxLength={500} required autoFocus />
            </label>
            <p className="muted small">
              Treat this link like a password. Team Tracker never shows it again, and nobody else sees your TripIt trips unless you add them.
            </p>
            <div className="tripit-buttons">
              <button className="btn btn-primary" disabled={busy !== null}>{busy === 'connect' ? 'Connecting…' : 'Connect'}</button>
              <button type="button" className="btn btn-secondary" disabled={busy !== null} onClick={() => { setConnecting(false); setUrl(''); setError(null); }}>Cancel</button>
            </div>
          </form>
        )}
      </div>
    );
  }

  const { fresh, existing, skipped, missing } = groupItems(items, myTrips, todayISO());

  const row = (item: TripItItem, note: ReactNode, addLabel: string, canSkip = false) => (
    <li key={item.tripit_id}>
      <div>
        <b>{item.name}</b>
        <div className="small">{item.address && `${item.address}, `}{item.city ? `${item.city}, ${item.state} ${item.postal_code ?? ''}` : item.place || 'No location'} · {formatRange(item.start_date, item.end_date)}</div>
        {!item.city && <div className="muted small">Team Tracker can only map places in the United States.</div>}
        {note && <div className="muted small">{note}</div>}
      </div>
      <div className="tripit-buttons">
        {item.city && (
          <button className="btn btn-secondary btn-sm" disabled={busy !== null} onClick={() => add(item)} aria-label={`${addLabel}: ${item.name}`}>
            {busy === item.tripit_id ? 'Working…' : addLabel}
          </button>
        )}
        {canSkip && <button className="btn btn-danger-ghost btn-sm" disabled={busy !== null} onClick={() => skip(item)} aria-label={`Skip: ${item.name}`}>Skip</button>}
      </div>
    </li>
  );

  return (
    <div className="card tripit">
      <div className="tripit-head">
        <div>
          <h2 className="card-title">TripIt</h2>
          <p className="muted small">
            {status.last_synced_at ? `Last checked ${new Date(status.last_synced_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}. ` : ''}
            Checked daily. Only you can see this list.
          </p>
        </div>
        <div className="tripit-buttons">
          <button className="btn btn-secondary btn-sm" disabled={busy !== null} onClick={() => run('sync', () => callFunction('tripit-sync', { action: 'sync' }))}>
            {busy === 'sync' ? 'Checking…' : 'Sync now'}
          </button>
          <button className="btn btn-danger-ghost btn-sm" disabled={busy !== null} onClick={disconnect}>Disconnect</button>
        </div>
      </div>
      {alert || (status.last_error && <div className="alert alert-warning" role="alert">{status.last_error}</div>)}
      {missing.map(({ item, trip }) => (
        <div key={item.tripit_id} className="alert alert-warning">
          <b>{trip.event_name || item.name}</b> ({formatRange(trip.start_date, trip.end_date)}) is no longer in TripIt. If it was canceled, delete it from the list below.
        </div>
      ))}
      {fresh.length > 0 ? (
        <ul className="tripit-list">{fresh.map((i) => row(i, null, 'Add', true))}</ul>
      ) : (
        <p className="muted">No new trips to add.</p>
      )}
      {existing.length > 0 && (
        <details>
          <summary className="small">Already in Team Tracker ({existing.length})</summary>
          <ul className="tripit-list">
            {existing.map(({ item, trip }) =>
              row(item, `Looks like your trip “${trip.event_name || trip.city}”, ${formatRange(trip.start_date, trip.end_date)}. That one won't update from TripIt.`, 'Add anyway'))}
          </ul>
        </details>
      )}
      {skipped.length > 0 && (
        <details>
          <summary className="small">Skipped ({skipped.length})</summary>
          <ul className="tripit-list">{skipped.map((i) => row(i, null, 'Add'))}</ul>
        </details>
      )}
    </div>
  );
}
