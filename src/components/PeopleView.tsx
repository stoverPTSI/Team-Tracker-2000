import { useMemo, useState, type FormEvent } from 'react';
import { callAdminFunction, siteUrl, supabase } from '../lib/supabase';
import { formatRange, todayISO } from '../lib/dates';
import { isValidEmail, isValidPassword } from '../lib/password';
import { ADDRESS_LABELS, byLastName, colorFor, displayName, lastFirstName, ROLE_LABELS, type DefaultLocation, type Profile, type Role, type Trip } from '../lib/types';
import { PasswordChecklist } from './PasswordChecklist';

interface Props {
  me: Profile;
  trips: Trip[];
  profiles: Profile[];
  people: Map<string, Profile>;
  locations: DefaultLocation[];
  onAddresses: (p: Profile) => void;
  onChanged: () => void;
}

export function PeopleView({ me, trips, profiles, people, locations, onAddresses, onChanged }: Props) {
  const isAdmin = me.role === 'admin';
  const today = todayISO();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [showInvite, setShowInvite] = useState(false);

  const rows = useMemo(
    () => profiles.filter((p) => (isAdmin ? true : p.supervisor_id === me.id)).sort(byLastName),
    [profiles, isAdmin, me.id],
  );
  const supervisors = profiles.filter((p) => p.role === 'supervisor' || p.role === 'admin').sort(byLastName);

  function whereNow(id: string) {
    const t = trips.find((x) => x.user_id === id && x.start_date <= today && x.end_date >= today);
    if (t) return `${t.city}, ${t.state}`;
    const l = locations.find((x) => x.user_id === id);
    return <span className="muted">{l ? `${ADDRESS_LABELS[l.kind]}: ${l.city}, ${l.state}` : 'Not traveling'}</span>;
  }
  function nextTrip(id: string) {
    return trips.filter((x) => x.user_id === id && x.start_date > today).sort((a, b) => a.start_date.localeCompare(b.start_date))[0];
  }

  async function sendPasswordEmail(p: Profile) {
    setMessage(null);
    try {
      await callAdminFunction({ action: 'send_password_email', email: p.email, redirectTo: siteUrl() });
      setMessage({ kind: 'success', text: `Password setup email sent to ${p.email}.` });
    } catch (e) {
      setMessage({ kind: 'error', text: (e as Error).message });
    }
  }

  async function remove(p: Profile) {
    if (!window.confirm(`Delete ${displayName(p)} (${p.email}) and all of their trips? This can't be undone.`)) return;
    setMessage(null);
    try {
      await callAdminFunction({ action: 'delete', user_id: p.id });
      setMessage({ kind: 'success', text: `${displayName(p)} was deleted.` });
      onChanged();
    } catch (e) {
      setMessage({ kind: 'error', text: (e as Error).message });
    }
  }

  return (
    <section>
      <div className="page-head">
        <div>
          <div className="overline">{isAdmin ? 'Administration' : 'Supervisor'}</div>
          <h1>{isAdmin ? 'Users' : 'My team'}</h1>
        </div>
        {isAdmin && (
          <div className="page-actions">
            <button className="btn btn-accent" onClick={() => setShowInvite((v) => !v)}>{showInvite ? 'Close' : '+ Add user'}</button>
          </div>
        )}
      </div>

      {message && <div className={`alert alert-${message.kind}`} role={message.kind === 'error' ? 'alert' : 'status'}>{message.text}</div>}
      {isAdmin && showInvite && (
        <InviteForm
          supervisors={supervisors}
          onDone={(text) => {
            setShowInvite(false);
            setMessage({ kind: 'success', text });
            onChanged();
          }}
        />
      )}

      <div className="card">
        {rows.length === 0 ? (
          <p className="muted">{isAdmin ? 'No users yet.' : 'No one is assigned to you yet. Your administrator assigns team members.'}</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  {isAdmin && <th>Role</th>}
                  {isAdmin && <th>Supervisor</th>}
                  <th>Today</th>
                  <th>Next trip</th>
                  {isAdmin && <th><span className="sr-only">Actions</span></th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((p) =>
                  editingId === p.id ? (
                    <EditRow
                      key={p.id}
                      profile={p}
                      me={me}
                      supervisors={supervisors.filter((s) => s.id !== p.id)}
                      onCancel={() => setEditingId(null)}
                      onSaved={() => {
                        setEditingId(null);
                        setMessage({ kind: 'success', text: `Saved ${displayName(p)}.` });
                        onChanged();
                      }}
                      onError={(text) => setMessage({ kind: 'error', text })}
                    />
                  ) : (
                    <tr key={p.id}>
                      <td>
                        <i className="dot" style={{ background: colorFor(p.id) }} aria-hidden="true" /> <b>{lastFirstName(p)}</b>
                        <div className="muted small">{p.email}</div>
                      </td>
                      {isAdmin && <td><span className={`role-chip role-${p.role}`}>{ROLE_LABELS[p.role]}</span></td>}
                      {isAdmin && <td>{p.supervisor_id ? lastFirstName(people.get(p.supervisor_id)) : <span className="muted">—</span>}</td>}
                      <td>{whereNow(p.id)}</td>
                      <td>
                        {(() => {
                          const n = nextTrip(p.id);
                          return n ? <>{n.city}, {n.state}<div className="muted small">{formatRange(n.start_date, n.end_date)}</div></> : <span className="muted">None entered</span>;
                        })()}
                      </td>
                      {isAdmin && (
                        <td className="actions">
                          <button className="btn btn-secondary btn-sm" onClick={() => setEditingId(p.id)}>Edit</button>
                          <button className="btn btn-secondary btn-sm" onClick={() => onAddresses(p)}>Addresses</button>
                          <button className="btn btn-secondary btn-sm" onClick={() => sendPasswordEmail(p)} title="Email a link to set a new password">Reset password</button>
                          {p.id !== me.id && <button className="btn btn-danger-ghost btn-sm" onClick={() => remove(p)}>Delete</button>}
                        </td>
                      )}
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

function EditRow({ profile, me, supervisors, onCancel, onSaved, onError }: {
  profile: Profile;
  me: Profile;
  supervisors: Profile[];
  onCancel: () => void;
  onSaved: () => void;
  onError: (msg: string) => void;
}) {
  const [firstName, setFirstName] = useState(profile.first_name);
  const [lastName, setLastName] = useState(profile.last_name);
  const [role, setRole] = useState<Role>(profile.role);
  const [sup, setSup] = useState(profile.supervisor_id ?? '');
  const [busy, setBusy] = useState(false);
  const isSelf = profile.id === me.id;

  async function save() {
    if (!firstName.trim() || !lastName.trim()) return onError('Enter both a first and a last name.');
    setBusy(true);
    const { error } = await supabase.rpc('admin_update_profile', {
      p_id: profile.id,
      p_first_name: firstName.trim(),
      p_last_name: lastName.trim(),
      p_role: role,
      p_supervisor_id: sup || null,
    });
    setBusy(false);
    if (error) onError(error.message);
    else onSaved();
  }

  return (
    <tr className="editing">
      <td>
        <div className="name-edit">
          <input aria-label="First name" placeholder="First name" value={firstName} onChange={(e) => setFirstName(e.target.value)} />
          <input aria-label="Last name" placeholder="Last name" value={lastName} onChange={(e) => setLastName(e.target.value)} />
        </div>
        <div className="muted small">{profile.email}</div>
      </td>
      <td>
        <select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value as Role)} disabled={isSelf} title={isSelf ? "You can't change your own role" : undefined}>
          <option value="user">User</option>
          <option value="supervisor">Supervisor</option>
          <option value="admin">Admin</option>
        </select>
      </td>
      <td>
        <select aria-label="Supervisor" value={sup} onChange={(e) => setSup(e.target.value)}>
          <option value="">None</option>
          {supervisors.map((s) => <option key={s.id} value={s.id}>{lastFirstName(s)}</option>)}
        </select>
      </td>
      <td colSpan={2} />
      <td className="actions">
        <button className="btn btn-primary btn-sm" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button className="btn btn-secondary btn-sm" onClick={onCancel}>Cancel</button>
      </td>
    </tr>
  );
}

function InviteForm({ supervisors, onDone }: { supervisors: Profile[]; onDone: (msg: string) => void }) {
  const [email, setEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [role, setRole] = useState<Role>('user');
  const [sup, setSup] = useState('');
  const [method, setMethod] = useState<'email' | 'temp'>('temp');
  const [tempPw, setTempPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!isValidEmail(email)) return setError('Enter a valid email address.');
    if (!firstName.trim() || !lastName.trim()) return setError('Enter both a first and a last name.');
    if (method === 'temp' && !isValidPassword(tempPw)) return setError("The temporary password doesn't meet the password rules.");
    setBusy(true);
    try {
      await callAdminFunction({
        action: method === 'email' ? 'invite' : 'create',
        email: email.trim().toLowerCase(),
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        role,
        supervisor_id: sup || null,
        password: method === 'temp' ? tempPw : undefined,
        redirectTo: siteUrl(),
      });
      onDone(
        method === 'email'
          ? `Invite emailed to ${email}.`
          : `Account created for ${email}. Give them the temporary password; they'll be asked to replace it when they first sign in.`,
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card invite" onSubmit={submit} noValidate>
      <h2 className="card-title">Add a user</h2>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      <div className="field-row">
        <label className="field grow"><span>First name</span><input value={firstName} onChange={(e) => setFirstName(e.target.value)} /></label>
        <label className="field grow"><span>Last name</span><input value={lastName} onChange={(e) => setLastName(e.target.value)} /></label>
      </div>
      <div className="field-row">
        <label className="field grow"><span>Email (their username)</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      </div>
      <div className="field-row">
        <label className="field grow">
          <span>Role</span>
          <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="user">User: sees only their own trips</option>
            <option value="supervisor">Supervisor: sees their team’s trips</option>
            <option value="admin">Admin: sees and manages everything</option>
          </select>
        </label>
        <label className="field grow">
          <span>Supervisor</span>
          <select value={sup} onChange={(e) => setSup(e.target.value)}>
            <option value="">None</option>
            {supervisors.map((s) => <option key={s.id} value={s.id}>{lastFirstName(s)}</option>)}
          </select>
        </label>
      </div>
      <fieldset className="field">
        <legend>How should they get in?</legend>
        <label className="radio"><input type="radio" checked={method === 'temp'} onChange={() => setMethod('temp')} /> I’ll set a temporary password and give it to them</label>
        <label className="radio"><input type="radio" checked={method === 'email'} onChange={() => setMethod('email')} /> Email them an invite link</label>
      </fieldset>
      {method === 'temp' && (
        <>
          <label className="field"><span>Temporary password</span><input type="text" autoComplete="off" value={tempPw} onChange={(e) => setTempPw(e.target.value)} /></label>
          <PasswordChecklist password={tempPw} />
        </>
      )}
      <div className="form-actions">
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'Working…' : method === 'email' ? 'Send invite' : 'Create account'}</button>
      </div>
    </form>
  );
}
