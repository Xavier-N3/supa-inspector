import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env, requireEnv } from './env';
import { HttpError } from './http';

const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

let admin: SupabaseClient | null = null;
export function adminClient(): SupabaseClient {
  requireEnv('supabase', 'service');
  if (!admin) admin = createClient(env.supabaseUrl()!, env.serviceRoleKey()!, opts);
  return admin;
}

export async function requireUser(req: Request) {
  requireEnv('supabase');
  const auth = req.headers.get('authorization') || '';
  const jwt = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!jwt) throw new HttpError(401, 'Sign in to use cloud mode.', 'unauthenticated');
  const client = createClient(env.supabaseUrl()!, env.anonKey()!, {
    ...opts,
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
  const { data, error } = await client.auth.getUser(jwt);
  if (error || !data.user) throw new HttpError(401, 'Your session expired. Sign in again.', 'session_expired');
  return { user: data.user, db: client };
}
