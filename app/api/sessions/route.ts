import { env } from '@/lib/server/env';
import { HttpError, clampInt, handleError, json, readJsonLimited } from '@/lib/server/http';
import { requireUser } from '@/lib/server/supabase';
import { createToken } from '@/lib/server/token';
import { requireEnv } from '@/lib/server/env';

export const dynamic = 'force-dynamic';

function appOrigin(req: Request) {
  return env.appUrl()?.replace(/\/$/, '') || new URL(req.url).origin;
}

export async function GET(req: Request) {
  try {
    const { db } = await requireUser(req);
    const { data, error } = await db.from('capture_sessions')
      .select('id,name,created_at,expires_at,revoked_at,last_seen_at,last_origin,request_count')
      .order('created_at', { ascending: false }).limit(50);
    if (error) throw error;
    return json({ sessions: data });
  } catch (err) { return handleError(err); }
}

export async function POST(req: Request) {
  try {
    requireEnv('token');
    const { db, user } = await requireUser(req);
    const body = await readJsonLimited(req, 2048).catch(() => ({})) as { name?: string; ttlHours?: number };
    const ttl = clampInt(String(body.ttlHours ?? 8), 8, 1, 72);
    const name = String(body.name || 'Bookmarklet').slice(0, 80);
    const expiresAt = new Date(Date.now() + ttl * 3600_000);
    const { data, error } = await db.from('capture_sessions')
      .insert({ user_id: user.id, name, expires_at: expiresAt.toISOString() })
      .select('id,name,created_at,expires_at,revoked_at,last_seen_at,last_origin,request_count').single();
    if (error) throw error;
    const token = createToken({ sid: data.id, uid: user.id, exp: expiresAt.getTime() });
    const origin = appOrigin(req);
    return json({
      session: data,
      token,
      captureUrl: `${origin}/api/capture`,
      agentUrl: `${origin}/agent.js?t=${encodeURIComponent(token)}`,
    }, 201);
  } catch (err) { return handleError(err); }
}

export async function DELETE(req: Request) {
  try {
    const { db } = await requireUser(req);
    const id = new URL(req.url).searchParams.get('id');
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, 'Missing or invalid session id.');
    const { error } = await db.from('capture_sessions').update({ revoked_at: new Date().toISOString() }).eq('id', id);
    if (error) throw error;
    return json({ ok: true });
  } catch (err) { return handleError(err); }
}
