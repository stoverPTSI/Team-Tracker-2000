import { supabase } from '../lib/supabase';
import { displayName, ROLE_LABELS, type Profile } from '../lib/types';

export type View = 'map' | 'trips' | 'people';

export function Header({ me, view, onView, onAddresses }: { me: Profile; view: View; onView: (v: View) => void; onAddresses: () => void }) {
  const tabs: { id: View; label: string }[] = [
    { id: 'map', label: 'Map' },
    { id: 'trips', label: 'Trips' },
  ];
  if (me.role === 'supervisor') tabs.push({ id: 'people', label: 'My Team' });
  if (me.role === 'admin') tabs.push({ id: 'people', label: 'Users' });

  return (
    <header className="header">
      <div className="header-inner">
        <div className="brand">
          <img src="./ptsi-logo-reversed.png" alt="ProTech Skills Institute" className="brand-logo" />
          <span className="brand-divider" aria-hidden="true" />
          <span className="brand-app">Team Tracker</span>
        </div>
        <nav className="tabs" aria-label="Main">
          {tabs.map((t) => (
            <button key={t.id} className={`tab ${view === t.id ? 'active' : ''}`} aria-current={view === t.id ? 'page' : undefined} onClick={() => onView(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
        <div className="user-box">
          <div className="user-text">
            <span className="user-name">{displayName(me)}</span>
            <span className={`role-chip role-${me.role}`}>{ROLE_LABELS[me.role]}</span>
          </div>
          <button className="btn btn-ghost-light btn-sm" onClick={onAddresses}>My addresses</button>
          <button className="btn btn-ghost-light btn-sm" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </div>
      <div className="accent-bar" aria-hidden="true" />
    </header>
  );
}
