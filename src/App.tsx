import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { clearAuthParamsFromUrl, initialAuthError, initialAuthType, isConfigured, supabase } from './lib/supabase';
import type { Person, Profile, Trip } from './lib/types';
import { AuthShell } from './components/AuthShell';
import { Login } from './components/Login';
import { SetPassword } from './components/SetPassword';
import { Header, type View } from './components/Header';
import { MapView } from './components/MapView';
import { TripsView } from './components/TripsView';
import { CalendarSetup } from './components/CalendarPanel';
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
        <p>Team Tracker isn't connected to its database yet. Once the administrator finishes setup, this page will show the sign-in screen.</p>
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
  const [shared, setShared] = useState<Trip[]>([]); // teammates' trips shared with me
  const [directory, setDirectory] = useState<Person[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>('map');

  const load = useCallback(async () => {
    const [p, t, s, d] = await Promise.all([
      supabase.from('profiles').select('*').order('full_name'),
      supabase.from('trips').select('*, trip_shares(user_id)').order('start_date'),
      supabase.rpc('shared_trips'),
      supabase.rpc('team_directory'),
    ]);
    const failed = p.error ?? t.error ?? s.error ?? d.error;
    if (failed) {
      setError(failed.message);
    } else {
      setProfiles(p.data as Profile[]);
      setTrips(t.data as Trip[]);
      setShared((s.data as Trip[]).map((x) => ({ ...x, address: null, postal_code: null, notes: null, share_all: false, trip_shares: [], from_calendar: false, from_teammate: true })));
      setDirectory(d.data as Person[]);
      setError(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const people = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const me = people.get(userId);
  // The Map and Trips screens also show teammates' shared trips, so they need those names too.
  const allTrips = useMemo(() => [...trips, ...shared], [trips, shared]);
  const allPeople = useMemo(() => {
    const m = new Map<string, Person>(people);
    for (const p of directory) if (!m.has(p.id) && shared.some((t) => t.user_id === p.id)) m.set(p.id, p);
    return m;
  }, [people, directory, shared]);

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
        {view === 'map' && <MapView me={me} trips={allTrips} people={allPeople} />}
        {view === 'trips' && <TripsView me={me} trips={allTrips} people={allPeople} profiles={profiles} directory={directory} onChanged={load} />}
        {view === 'people' && <PeopleView me={me} trips={trips} profiles={profiles} people={people} onChanged={load} />}
        {view === 'people' && me.role === 'admin' && <CalendarSetup />}
      </main>
      <footer className="footer">ProTech Skills Institute · Team Tracker</footer>
    </div>
  );
}
