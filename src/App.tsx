import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { clearAuthParamsFromUrl, initialAuthError, initialAuthType, isConfigured, supabase } from './lib/supabase';
import type { Profile, Trip } from './lib/types';
import { AuthShell } from './components/AuthShell';
import { Login } from './components/Login';
import { SetPassword } from './components/SetPassword';
import { Header, type View } from './components/Header';
import { MapView } from './components/MapView';
import { TripsView } from './components/TripsView';
import { PeopleView } from './components/PeopleView';

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [passwordFlow, setPasswordFlow] = useState<'invite' | 'recovery' | null>(
    initialAuthType === 'invite' || initialAuthType === 'recovery' ? initialAuthType : null,
  );

  useEffect(() => {
    if (!isConfigured) return;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === 'PASSWORD_RECOVERY') setPasswordFlow('recovery');
      if (event === 'SIGNED_OUT') setPasswordFlow(null);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  if (!isConfigured) {
    return (
      <AuthShell title="Almost ready">
        <p>Team Tracker 2000 isn't connected to its database yet. Once the administrator finishes setup, this page will show the sign-in screen.</p>
      </AuthShell>
    );
  }
  if (!ready) return <div className="splash" aria-busy="true">Loading…</div>;
  if (!session) return <Login initialError={initialAuthError} />;

  const mustSetPassword = passwordFlow !== null || session.user.user_metadata?.must_change_password === true;
  if (mustSetPassword) {
    return (
      <SetPassword
        reason={passwordFlow ?? 'temporary'}
        onDone={() => {
          setPasswordFlow(null);
          clearAuthParamsFromUrl();
        }}
      />
    );
  }
  return <Main session={session} />;
}

function Main({ session }: { session: Session }) {
  const userId = session.user.id;
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>('map');

  const load = useCallback(async () => {
    const [p, t] = await Promise.all([
      supabase.from('profiles').select('*').order('full_name'),
      supabase.from('trips').select('*').order('start_date'),
    ]);
    if (p.error || t.error) {
      setError((p.error ?? t.error)!.message);
    } else {
      setProfiles(p.data as Profile[]);
      setTrips(t.data as Trip[]);
      setError(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const people = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const me = people.get(userId);

  if (loading) return <div className="splash" aria-busy="true">Loading your data…</div>;
  if (!me) {
    return (
      <AuthShell title="Account not set up">
        <p>{error ?? "Your sign-in worked, but there's no Team Tracker profile for this account. Ask your administrator to check your account."}</p>
        <button className="btn btn-secondary" onClick={() => supabase.auth.signOut()}>Sign out</button>
      </AuthShell>
    );
  }

  return (
    <div className="app">
      <Header me={me} view={view} onView={setView} />
      <main className="content">
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        {view === 'map' && <MapView me={me} trips={trips} people={people} />}
        {view === 'trips' && <TripsView me={me} trips={trips} people={people} onChanged={load} />}
        {view === 'people' && <PeopleView me={me} trips={trips} profiles={profiles} people={people} onChanged={load} />}
      </main>
      <footer className="footer">ProTech Skills Institute · Team Tracker 2000</footer>
    </div>
  );
}
