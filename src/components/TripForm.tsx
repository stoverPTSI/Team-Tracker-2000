import { useEffect, useRef, useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { geocode } from '../lib/geocode';
import { stillMatches, suggestionsEnabled, type Place } from '../lib/suggest';
import { formatRange, rangesOverlap, todayISO } from '../lib/dates';
import { US_STATES } from '../lib/states';
import { displayName, type Person, type Profile, type Sharing, type Trip } from '../lib/types';
import { SharePicker } from './PeoplePicker';
import { PlaceInput } from './PlaceInput';

interface Props {
  me: Profile;
  profiles: Profile[];
  directory: Person[]; // everyone a trip can be shared with
  allTrips: Trip[];
  existing: Trip | null;
  onClose: () => void;
  onSaved: () => void;
}

export function TripForm({ me, profiles, directory, allTrips, existing, onClose, onSaved }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [userId, setUserId] = useState(existing?.user_id ?? me.id);
  const [eventName, setEventName] = useState(existing?.event_name ?? '');
  const [address, setAddress] = useState(existing?.address ?? '');
  const [city, setCity] = useState(existing?.city ?? '');
  const [state, setState] = useState(existing?.state ?? '');
  const [postal, setPostal] = useState(existing?.postal_code ?? '');
  const [picked, setPicked] = useState<Place | null>(null);
  const [start, setStart] = useState(existing?.start_date ?? todayISO());
  const [end, setEnd] = useState(existing?.end_date ?? todayISO());
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [sharing, setSharing] = useState<Sharing>({ everyone: existing?.share_all ?? false, ids: existing?.trip_shares.map((s) => s.user_id) ?? [] });
  const [savedId, setSavedId] = useState(existing?.id ?? null); // set once saved, so a retry never adds the trip twice
  const [errors, setErrors] = useState<string[]>([]);
  const [overlapAck, setOverlapAck] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const d = dialogRef.current;
    if (d && !d.open) d.showModal();
  }, []);

  const shareable = directory.filter((p) => p.id !== userId);
  const overlaps = allTrips.filter((t) => t.user_id === userId && t.id !== savedId && start && end && rangesOverlap(t.start_date, t.end_date, start, end));
  const overlapKey = overlaps.map((t) => t.id).join(',') + `|${start}|${end}|${userId}`;

  function pickAddress(p: Place) {
    setAddress(p.address);
    setCity(p.city);
    setState(p.state);
    setPostal(p.postalCode);
    setPicked(p);
  }
  function pickCity(p: Place) {
    if (p.city !== city.trim() || p.state !== state) setPostal(''); // the old ZIP belongs to the old city
    setCity(p.city);
    setState(p.state);
    setPicked(p);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problems: string[] = [];
    if (!city.trim()) problems.push('City is required.');
    if (!state) problems.push('State is required.');
    if (!start) problems.push('Start date is required.');
    if (!end) problems.push('End date is required.');
    if (start && end && end < start) problems.push("End date can't be before the start date.");
    if (postal.trim() && !/^\d{5}(-\d{4})?$/.test(postal.trim())) problems.push('ZIP code should look like 12345 or 12345-6789.');
    setErrors(problems);
    if (problems.length) return;

    if (overlaps.length && overlapAck !== overlapKey) {
      setOverlapAck(overlapKey);
      return; // show the warning; a second click on Save confirms
    }

    setBusy(true);
    try {
      const unchangedLocation =
        existing && existing.address === (address.trim() || null) && existing.city === city.trim() && existing.state === state && existing.postal_code === (postal.trim() || null);
      const coords = unchangedLocation
        ? { latitude: existing!.latitude, longitude: existing!.longitude }
        : picked && stillMatches(picked, { address, city, state, postalCode: postal })
          ? { latitude: picked.latitude, longitude: picked.longitude }
          : await geocode({ address, city, state, postalCode: postal.trim() || null });

      const row = {
        user_id: userId,
        event_name: eventName.trim() || null,
        address: address.trim() || null,
        city: city.trim(),
        state,
        postal_code: postal.trim() || null,
        latitude: coords.latitude,
        longitude: coords.longitude,
        start_date: start,
        end_date: end,
        notes: notes.trim() || null,
      };
      const saved = await (savedId ? supabase.from('trips').update(row).eq('id', savedId) : supabase.from('trips').insert(row)).select('id').single();
      if (saved.error) throw new Error(saved.error.message);
      setSavedId(saved.data.id);
      const ids = sharing.ids.filter((id) => id !== userId);
      const wasShared = existing && (existing.share_all || existing.trip_shares.length > 0);
      if (sharing.everyone || ids.length > 0 || wasShared) {
        const { error } = await supabase.rpc('set_trip_sharing', { p_trip_id: saved.data.id, p_everyone: sharing.everyone, p_people: ids });
        if (error) throw new Error(`The trip was saved, but sharing wasn't updated. Try saving again. (${error.message})`);
      }
      onSaved();
    } catch (err) {
      setErrors([(err as Error).message]);
    } finally {
      setBusy(false);
    }
  }

  const showOverlapWarning = overlaps.length > 0 && overlapAck === overlapKey;

  return (
    <dialog ref={dialogRef} className="modal" onCancel={onClose} aria-labelledby="trip-form-title">
      <form onSubmit={submit} noValidate>
        <div className="modal-head">
          <h2 id="trip-form-title">{existing ? 'Edit trip' : 'Add a trip'}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="modal-body">
          {errors.length > 0 && (
            <div className="alert alert-error" role="alert">
              {errors.map((er) => <div key={er}>{er}</div>)}
            </div>
          )}
          {me.role === 'admin' && (
            <label className="field">
              <span>Employee</span>
              <select value={userId} onChange={(e) => setUserId(e.target.value)}>
                {[...profiles].sort((a, b) => displayName(a).localeCompare(displayName(b))).map((p) => (
                  <option key={p.id} value={p.id}>{displayName(p)}</option>
                ))}
              </select>
            </label>
          )}
          <label className="field">
            <span>Event name <em>optional</em></span>
            <input value={eventName} onChange={(e) => setEventName(e.target.value)} maxLength={200} placeholder="e.g. Regional JATC visit" />
          </label>
          <PlaceInput
            label={<>Street address <em>optional</em></>}
            kind="address"
            value={address}
            onChange={setAddress}
            onPick={pickAddress}
            maxLength={300}
            placeholder={suggestionsEnabled ? 'Start typing an address or place name' : undefined}
          />
          <div className="field-row">
            <PlaceInput
              label={<>City <b className="req" aria-hidden="true">*</b></>}
              className="grow"
              kind="city"
              value={city}
              onChange={setCity}
              onPick={pickCity}
              required
              maxLength={120}
            />
            <label className="field">
              <span>State <b className="req" aria-hidden="true">*</b></span>
              <select value={state} onChange={(e) => setState(e.target.value)} required>
                <option value="">Select…</option>
                {US_STATES.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
              </select>
            </label>
            <label className="field zip">
              <span>ZIP <em>optional</em></span>
              <input value={postal} onChange={(e) => setPostal(e.target.value)} inputMode="numeric" maxLength={10} autoComplete="postal-code" />
            </label>
          </div>
          {suggestionsEnabled && (
            <p className="muted place-credit">
              Address suggestions powered by <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Geoapify</a>, ©{' '}
              <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors
            </p>
          )}
          <div className="field-row">
            <label className="field grow">
              <span>Start date <b className="req" aria-hidden="true">*</b></span>
              <input type="date" value={start} onChange={(e) => { setStart(e.target.value); if (end < e.target.value) setEnd(e.target.value); }} required />
            </label>
            <label className="field grow">
              <span>End date <b className="req" aria-hidden="true">*</b></span>
              <input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} required />
            </label>
          </div>
          <label className="field">
            <span>Notes <em>optional</em></span>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} maxLength={2000} />
          </label>
          {shareable.length > 0 && (
            <>
              <SharePicker people={shareable} value={{ everyone: sharing.everyone, ids: sharing.ids.filter((id) => id !== userId) }} onChange={setSharing} />
              <p className="muted small share-note">
                Teammates you pick see the name, event, city and dates, but not the street address or notes. {userId === me.id ? 'Your' : 'Their'} supervisor and admins always see the whole trip.
              </p>
            </>
          )}
          {showOverlapWarning && (
            <div className="alert alert-warning" role="alert">
              This overlaps with {overlaps.length === 1 ? 'another trip' : `${overlaps.length} other trips`}:{' '}
              {overlaps.map((t) => `${t.city}, ${t.state} (${formatRange(t.start_date, t.end_date)})`).join('; ')}. Click <b>Save anyway</b> to keep both.
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : showOverlapWarning ? 'Save anyway' : 'Save trip'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
