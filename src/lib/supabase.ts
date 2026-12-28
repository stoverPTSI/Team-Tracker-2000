import { createClient } from '@supabase/supabase-js';

// Read the auth redirect type (invite / recovery) before supabase-js consumes and clears the URL hash.
const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
const queryParams = new URLSearchParams(window.location.search);

export const initialAuthType: string | null = hashParams.get('type') ?? queryParams.get('type');
export const initialAuthError: string | null =
  hashParams.get('error_description') ?? queryParams.get('error_description');

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isConfigured = Boolean(url && anonKey);

export const supabase = createClient(url || 'http://localhost:54321', anonKey || 'not-configured', {
  auth: { flowType: 'implicit', detectSessionInUrl: true, persistSession: true, autoRefreshToken: true },
});

/** The address of this app, used as the redirect target for invite and password emails. */
export function siteUrl(): string {
  return window.location.origin + window.location.pathname;
}

export function clearAuthParamsFromUrl(): void {
  window.history.replaceState(null, '', siteUrl());
}

export const callAdminFunction = <T = unknown>(body: Record<string, unknown>) => callFunction<T>('admin-users', body);

/** Calls an Edge Function and turns its error responses into readable messages. */
export async function callFunction<T = void>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let message = error.message;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      try {
        const payload = await ctx.json();
        if (payload?.error) message = payload.error;
      } catch {
        /* keep the generic message */
      }
    }
    throw new Error(message);
  }
  return data as T;
}
