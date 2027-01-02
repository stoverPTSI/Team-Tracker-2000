import { useEffect, useRef, useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { geocode } from '../lib/geocode';
import { stillMatches, suggestionsEnabled, type Place } from '../lib/suggest';
import { US_STATES } from '../lib/states';
import { ADDRESS_LABELS, displayName, type AddressKind, type Profile, type SavedAddress } from '../lib/types';
import { PlaceInput } from './PlaceInput';

const KINDS: AddressKind[] = ['home', 'office'];

interface Draft {
  address: string;
  city: string;
  state: string;
  postalCode: string;
  picked: Place | null;
}
const EMPTY: Draft = { address: '', city: '', state: '', postalCode: '', picked: null };

const isBlank = (d: Draft) => !d.address.trim() && !d.city.trim() && !d.state && !d.postalCode.trim();

interface Props {
  person: Profile;
  isSelf: boolean;
  onClose: () => void;
  onSaved: () => void;
}

/** Home and office addresses, and which one the map shows when the person has no trip. */
export function AddressesForm({ person, isSelf, onClose, onSaved }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [saved, setSaved] = useState<SavedAddress[] | null>(null); // null until loaded
  const [drafts, setDrafts] = useState<Record<AddressKind, Draft>>({ home: EMPTY, office: EMPTY });
  const [chosen, setChosen] = useState<AddressKind | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const d = dialogRef.current;
    if (d && !d.open) d.showModal();
  }, []);

  useEffect(() => {
    let current = true;
    supabase.from('addresses').select('*').eq('user_id', person.id).then(({ data, error }) => {
      if (!current) return;
      if (error) return setErrors([`Couldn't load the saved addresses. Close this and try again. (${error.message})`]);
      const rows = data as SavedAddress[];
      const draft = (kind: AddressKind): Draft => {
        const r = rows.find((x) => x.kind === kind);
        return r ? { address: r.address ?? '', city: r.city, state: r.state, postalCode: r.postal_code ?? '', picked: null } : EMPTY;
      };
      setDrafts({ home: draft('home'), office: draft('office') });
      setChosen(rows.find((x) => x.is_default)?.kind ?? null);
      setSaved(rows);
    });
    return () => { current = false; };
  }, [person.id]);

  const change = (kind: AddressKind, part: Partial<Draft>) => setDrafts((d) => ({ ...d, [kind]: { ...d[kind], ...part } }));
  // Emptying an address also stops it from being the default.
  const defaultKind = chosen && !isBlank(drafts[chosen]) ? chosen : null;

  async function toRow(kind: AddressKind) {
    const d = drafts[kind];
    if (isBlank(d)) return null;
    const text = { address: d.address.trim() || null, city: d.city.trim(), state: d.state, postal_code: d.postalCode.trim() || null };
    const old = saved?.find((r) => r.kind === kind);
    const unchanged = old && old.address === text.address && old.city === text.city && old.state === text.state && old.postal_code === text.postal_code;
    const spot = unchanged ? old : d.picked && stillMatches(d.picked, d) ? d.picked : await geocode({ ...text, postalCode: text.postal_code });
    return { ...text, latitude: spot.latitude, longitude: spot.longitude };
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problems: string[] = [];
    for (const kind of KINDS) {
      const d = drafts[kind];
      if (isBlank(d)) continue;
      const name = ADDRESS_LABELS[kind];
      if (!d.city.trim()) problems.push(`${name}: city is required.`);
      if (!d.state) problems.push(`${name}: state is required.`);
      if (d.postalCode.trim() && !/^\d{5}(-\d{4})?$/.test(d.postalCode.trim())) problems.push(`${name}: ZIP code should look like 12345 or 12345-6789.`);
    }
    setErrors(problems);
    if (problems.length) return;

    setBusy(true);
    try {
      // One at a time: the free lookup service allows one request a second.
      const home = await toRow('home');
      const office = await toRow('office');
      const { error } = await supabase.rpc('save_addresses', { p_user_id: person.id, p_home: home, p_office: office, p_default: defaultKind });
      if (error) throw new Error(error.message);
      onSaved();
    } catch (err) {
      setErrors([(err as Error).message]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialogRef} className="modal" onCancel={onClose} aria-labelledby="addresses-title">
      <form onSubmit={submit} noValidate>
        <div className="modal-head">
          <h2 id="addresses-title">{isSelf ? 'My addresses' : `Addresses for ${displayName(person)}`}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="modal-body">
          {errors.length > 0 && (
            <div className="alert alert-error" role="alert">
              {errors.map((er) => <div key={er}>{er}</div>)}
            </div>
          )}
          {!saved ? (
            errors.length === 0 && <p className="muted">Loading…</p>
          ) : (
            <>
              <p className="muted small">Both addresses are optional. A city and state are enough.</p>
              {KINDS.map((kind) => (
                <AddressFields key={kind} kind={kind} value={drafts[kind]} onChange={(part) => change(kind, part)} />
              ))}
              {suggestionsEnabled && (
                <p className="muted place-credit">
                  Address suggestions powered by <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Geoapify</a>, ©{' '}
                  <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors
                </p>
              )}
              <fieldset className="field">
                <legend>{isSelf ? 'When I’m not traveling, show me at' : 'When they’re not traveling, show them at'}</legend>
                <div className="radio-row">
                  <label className="radio"><input type="radio" name="default-location" checked={defaultKind === null} onChange={() => setChosen(null)} /> Not on the map</label>
                  {KINDS.map((kind) => (
                    <label className="radio" key={kind}>
                      <input type="radio" name="default-location" checked={defaultKind === kind} disabled={isBlank(drafts[kind])} onChange={() => setChosen(kind)} /> {ADDRESS_LABELS[kind]}
                    </label>
                  ))}
                </div>
              </fieldset>
              <p className="muted small">
                Only {isSelf ? 'you' : 'this person'} and admins can see these full addresses. {isSelf ? 'Your' : 'Their'} supervisor sees just the one chosen here: a home as the city and an approximate pin, an office in full.
              </p>
            </>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !saved}>{busy ? 'Saving…' : 'Save addresses'}</button>
        </div>
      </form>
    </dialog>
  );
}

function AddressFields({ kind, value, onChange }: { kind: AddressKind; value: Draft; onChange: (part: Partial<Draft>) => void }) {
  const name = ADDRESS_LABELS[kind];
  return (
    <div className="address-block" role="group" aria-label={`${name} address`}>
      <div className="address-head">
        <h3>{name}</h3>
        {!isBlank(value) && <button type="button" className="link-btn" onClick={() => onChange(EMPTY)} aria-label={`Clear ${name.toLowerCase()} address`}>Clear</button>}
      </div>
      <PlaceInput
        label={<>Street address <em>optional</em></>}
        kind="address"
        value={value.address}
        onChange={(address) => onChange({ address })}
        onPick={(p) => onChange({ address: p.address, city: p.city, state: p.state, postalCode: p.postalCode, picked: p })}
        maxLength={300}
        placeholder={suggestionsEnabled ? 'Start typing an address' : undefined}
      />
      <div className="field-row">
        <PlaceInput
          label="City"
          className="grow"
          kind="city"
          value={value.city}
          onChange={(city) => onChange({ city })}
          onPick={(p) => onChange({ city: p.city, state: p.state, picked: p, ...(p.city !== value.city.trim() || p.state !== value.state ? { postalCode: '' } : {}) })}
          maxLength={120}
        />
        <label className="field">
          <span>State</span>
          <select value={value.state} onChange={(e) => onChange({ state: e.target.value })}>
            <option value="">Select…</option>
            {US_STATES.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
          </select>
        </label>
        <label className="field zip">
          <span>ZIP <em>optional</em></span>
          <input value={value.postalCode} onChange={(e) => onChange({ postalCode: e.target.value })} inputMode="numeric" maxLength={10} autoComplete="off" />
        </label>
      </div>
    </div>
  );
}
