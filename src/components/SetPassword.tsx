import { useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { isValidPassword } from '../lib/password';
import { AuthShell } from './AuthShell';
import { PasswordChecklist } from './PasswordChecklist';

const TITLES = {
  invite: 'Welcome! Create your password',
  recovery: 'Choose a new password',
  temporary: 'Replace your temporary password',
};

export function SetPassword({ reason, onDone }: { reason: keyof typeof TITLES; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!isValidPassword(password)) return setError("Your password doesn't meet all the requirements yet.");
    if (password !== confirm) return setError("The two passwords don't match.");
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password, data: { must_change_password: false } });
    setBusy(false);
    if (error) setError(error.message);
    else onDone();
  }

  return (
    <AuthShell title={TITLES[reason]}>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      <form onSubmit={submit} noValidate>
        <label className="field">
          <span>New password</span>
          <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        </label>
        <PasswordChecklist password={password} />
        <label className="field">
          <span>Confirm password</span>
          <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
        <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save password'}
        </button>
      </form>
      <button type="button" className="link-btn" onClick={() => supabase.auth.signOut()}>Sign out</button>
    </AuthShell>
  );
}
