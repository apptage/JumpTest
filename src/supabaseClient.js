import { createClient } from '@supabase/supabase-js';
import { appEnvName, publicEnv } from './env.public.js';

// Keys from .env.local (local) or Vercel env (production). See .env.example.
const SUPABASE_URL = publicEnv('SUPABASE_URL');
const SUPABASE_ANON_KEY = publicEnv('SUPABASE_ANON_KEY');

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  throw new Error(
    'Missing NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY. Copy .env.example to .env.local (or set in Vercel).'
  );
}

export const appEnv = appEnvName();

/* The database refuses every request from someone whose access was removed
   (refuse_blocked_people, 202612310011). Tell the app, so an open page signs out. */
export const ACCESS_REMOVED_EVENT = 'miaro:access-removed';
async function fetchWithAccessCheck(input, init) {
  const res = await fetch(input, init);
  if (res.status === 403 && typeof window !== 'undefined') {
    const body = await res.clone().json().catch(() => null);
    if (body?.code === 'ACCESS_REMOVED') window.dispatchEvent(new Event(ACCESS_REMOVED_EVENT));
  }
  return res;
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { fetch: fetchWithAccessCheck } });
