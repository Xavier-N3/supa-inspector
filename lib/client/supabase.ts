'use client';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | null | undefined;

export function cloudConfigured() {
  return !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

export function inspectorSupabase(): SupabaseClient | null {
  if (client !== undefined) return client;
  client = cloudConfigured()
    ? createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
        auth: { persistSession: true, autoRefreshToken: true, storageKey: 'supa-inspector-auth' },
      })
    : null;
  return client;
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const sb = inspectorSupabase();
  if (!sb) throw new ApiError(503, 'Cloud mode is not configured on this deployment. Use Local bridge or Extension mode.', 'not_configured');
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new ApiError(401, 'Sign in to use cloud mode.', 'unauthenticated');
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: { 'content-type': 'application/json', ...(init.headers || {}), Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new ApiError(0, 'Could not reach the Supa Inspector API. Check your network connection.', 'network');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body.error || `Request failed (HTTP ${res.status}).`, body.code);
  return body as T;
}
