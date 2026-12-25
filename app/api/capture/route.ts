import { createAgentCore } from '@/lib/agent-core.js';
import { env } from '@/lib/server/env';
import { CAPTURE_CORS, HttpError, handleError, json, readJsonLimited } from '@/lib/server/http';
import { entryToRow } from '@/lib/server/rows';
import { adminClient } from '@/lib/server/supabase';
import { verifyToken } from '@/lib/server/token';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const core = createAgentCore();
const MAX_ENTRIES_PER_BATCH = 50;

const windows = new Map<string, { start: number; count: number }>();
function rateLimit(sid: string, n: number) {
  const now = Date.now();
  const w = windows.get(sid);
  if (!w || now - w.start > 60_000) { windows.set(sid, { start: now, count: n }); return; }
  w.count += n;
  if (w.count > env.rateLimitPerMin()) throw new HttpError(429, 'Capture rate limit exceeded for this connection.', 'rate_limited');
  if (windows.size > 5000) windows.clear();
}

// Session validity is cached briefly so busy pages don't hit the DB per batch.
const sessionCache = new Map<string, { ok: boolean; reason?: string; at: number }>();

async function checkSession(sid: string, uid: string) {
  const hit = sessionCache.get(sid);
  if (hit && Date.now() - hit.at < 15_000) return hit;
  const { data, error } = await adminClient()
    .from('capture_sessions').select('user_id, expires_at, revoked_at').eq('id', sid).maybeSingle();
  if (error) throw error;
  let res: { ok: boolean; reason?: string; at: number };
  if (!data || data.user_id !== uid) res = { ok: false, reason: 'Connection not found. It may have been deleted.', at: Date.now() };
  else if (data.revoked_at) res = { ok: false, reason: 'Connection was revoked.', at: Date.now() };
  else if (Date.parse(data.expires_at) < Date.now()) res = { ok: false, reason: 'Connection expired.', at: Date.now() };
  else res = { ok: true, at: Date.now() };
  sessionCache.set(sid, res);
  if (sessionCache.size > 5000) sessionCache.clear();
  return res;
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CAPTURE_CORS });
}

export async function POST(req: Request) {
  try {
    const v = verifyToken(req.headers.get('x-supa-inspector-token'));
    if (!v.ok) throw new HttpError(401, v.reason, 'bad_token');
    const { sid, uid } = v.payload;

    const s = await checkSession(sid, uid);
    if (!s.ok) throw new HttpError(401, s.reason!, 'session_invalid');

    const maxBody = env.maxBodyBytes();
    const body = await readJsonLimited(req, (maxBody * 2 + 16_384) * MAX_ENTRIES_PER_BATCH) as { entries?: unknown[] };
    if (!body || !Array.isArray(body.entries)) throw new HttpError(400, 'Expected { "entries": [...] }.', 'bad_shape');
    if (body.entries.length === 0) return json({ accepted: 0 }, 200, CAPTURE_CORS);
    if (body.entries.length > MAX_ENTRIES_PER_BATCH) throw new HttpError(413, `At most ${MAX_ENTRIES_PER_BATCH} entries per batch.`, 'too_many');
    rateLimit(sid, body.entries.length);

    // Defense in depth: the agent already redacted, but never trust the client.
    const rows = body.entries.map((raw) => entryToRow(core.sanitizeEntry(raw, { maxBody }), uid, sid));
    const origin = rows[0]?.page_origin ?? null;

    const db = adminClient();
    const { error } = await db.from('captured_requests').upsert(rows, { onConflict: 'user_id,client_id', ignoreDuplicates: true });
    if (error) throw error;
    await db.rpc('touch_capture_session', { p_session: sid, p_count: rows.length, p_origin: origin ?? '' });
    if (Math.random() < 0.2) await db.rpc('prune_captured_requests', { p_user: uid });

    return json({ accepted: rows.length }, 200, CAPTURE_CORS);
  } catch (err) {
    return handleError(err, CAPTURE_CORS);
  }
}
