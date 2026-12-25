import 'server-only';
import { NextResponse } from 'next/server';
import { ConfigError } from './env';

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

export const CAPTURE_CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, x-supa-inspector-token',
  'Access-Control-Max-Age': '86400',
};

export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

export function handleError(err: unknown, headers: Record<string, string> = {}) {
  if (err instanceof HttpError) return json({ error: err.message, code: err.code }, err.status, headers);
  if (err instanceof ConfigError) return json({ error: err.message, code: 'not_configured' }, 503, headers);
  const code = (err as { code?: string } | null)?.code;
  if (code === 'PGRST205' || code === '42P01' || code === 'PGRST202') {
    return json({ error: 'Supa Inspector tables or functions are missing. Run supabase/migrations/0001_supa_inspector.sql in the project set as NEXT_PUBLIC_SUPABASE_URL.', code: 'not_migrated' }, 503, headers);
  }
  const msg = String((err as { message?: string } | null)?.message ?? '');
  if (msg.includes('fetch failed') || msg.includes('ENOTFOUND') || msg.includes('ECONNREFUSED')) {
    return json({ error: 'Cannot reach the inspector Supabase project. Check NEXT_PUBLIC_SUPABASE_URL and that the project is not paused.', code: 'storage_unreachable' }, 503, headers);
  }
  if (code === 'PGRST301' || /invalid api key|jwt/i.test(msg)) {
    return json({ error: 'The inspector Supabase project rejected the server key. Check SUPABASE_SERVICE_ROLE_KEY.', code: 'storage_auth' }, 503, headers);
  }
  console.error('[supa-inspector]', err);
  return json({ error: 'Internal error. Check the server logs.' }, 500, headers);
}

export async function readJsonLimited(req: Request, maxBytes: number): Promise<unknown> {
  const len = Number(req.headers.get('content-length') || 0);
  if (len > maxBytes) throw new HttpError(413, `Payload too large (${len} bytes, limit ${maxBytes}).`, 'too_large');
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, `Payload too large (limit ${maxBytes} bytes).`, 'too_large');
  try { return JSON.parse(text); } catch { throw new HttpError(400, 'Malformed JSON body.', 'bad_json'); }
}

export function clampInt(v: string | null, d: number, min: number, max: number) {
  const n = v == null ? d : parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
}
