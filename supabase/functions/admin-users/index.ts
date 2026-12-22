// Admin-only user management for Team Tracker 2000.
// Runs with the service-role key (provided automatically by Supabase), so it checks
// that the caller is an admin before doing anything.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const ROLES = ['user', 'supervisor', 'admin'];

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
const fail = (status: number, error: string) => json(status, { error });

function passwordOk(pw: unknown): pw is string {
  return typeof pw === 'string' && pw.length >= 8 && /[a-z]/.test(pw) && /[A-Z]/.test(pw) && /[0-9]/.test(pw);
}
function emailOk(e: unknown): e is string {
  return typeof e === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return fail(405, 'Method not allowed');

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: caller, error: callerErr } = await admin.auth.getUser(jwt);
  if (callerErr || !caller.user) return fail(401, 'Please sign in again.');
  const { data: me } = await admin.from('profiles').select('role').eq('id', caller.user.id).single();
  if (me?.role !== 'admin') return fail(403, 'Only admins can manage users.');

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail(400, 'Invalid request.');
  }
  const redirectTo = typeof body.redirectTo === 'string' ? body.redirectTo : undefined;

  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  // An already-open copy of the previous site still sends full_name; the database splits it.
  const names = body.full_name !== undefined
    ? { full_name: text(body.full_name) }
    : { first_name: text(body.first_name), last_name: text(body.last_name) };
  const namesOk = Object.values(names).every(Boolean);

  async function applyProfile(userId: string) {
    const role = ROLES.includes(body.role as string) ? (body.role as string) : 'user';
    let supervisorId = typeof body.supervisor_id === 'string' && body.supervisor_id ? body.supervisor_id : null;
    if (supervisorId) {
      const { data: sup } = await admin.from('profiles').select('role').eq('id', supervisorId).single();
      if (!sup || !['supervisor', 'admin'].includes(sup.role)) supervisorId = null;
    }
    const { error } = await admin
      .from('profiles')
      .update({ ...names, role, supervisor_id: supervisorId })
      .eq('id', userId);
    if (error) throw error;
  }

  try {
    switch (body.action) {
      case 'invite': {
        if (!emailOk(body.email)) return fail(400, 'Enter a valid email address.');
        if (!namesOk) return fail(400, 'Enter both a first and a last name.');
        const { data, error } = await admin.auth.admin.inviteUserByEmail(body.email.toLowerCase(), {
          data: names,
          redirectTo,
        });
        if (error) return fail(400, error.message);
        await applyProfile(data.user.id);
        return json(200, { ok: true, id: data.user.id });
      }
      case 'create': {
        if (!emailOk(body.email)) return fail(400, 'Enter a valid email address.');
        if (!namesOk) return fail(400, 'Enter both a first and a last name.');
        if (!passwordOk(body.password)) {
          return fail(400, 'Password needs 8+ characters with at least one lowercase letter, one uppercase letter and one number.');
        }
        const { data, error } = await admin.auth.admin.createUser({
          email: body.email.toLowerCase(),
          password: body.password,
          email_confirm: true,
          user_metadata: { ...names, must_change_password: true },
        });
        if (error) return fail(400, error.message);
        await applyProfile(data.user.id);
        return json(200, { ok: true, id: data.user.id });
      }
      case 'send_password_email': {
        if (!emailOk(body.email)) return fail(400, 'Enter a valid email address.');
        const { error } = await admin.auth.resetPasswordForEmail(body.email, { redirectTo });
        if (error) return fail(400, error.message);
        return json(200, { ok: true });
      }
      case 'delete': {
        if (typeof body.user_id !== 'string') return fail(400, 'Missing user.');
        if (body.user_id === caller.user.id) return fail(400, "You can't delete your own account.");
        const { error } = await admin.auth.admin.deleteUser(body.user_id);
        if (error) return fail(400, error.message);
        return json(200, { ok: true });
      }
      default:
        return fail(400, 'Unknown action.');
    }
  } catch (e) {
    return fail(500, (e as Error).message ?? 'Something went wrong.');
  }
});
