import { HttpError, handleError, json, readJsonLimited } from '@/lib/server/http';
import { requireUser } from '@/lib/server/supabase';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const { db } = await requireUser(req);
    const { data, error } = await db.from('request_templates').select('*').order('created_at', { ascending: false }).limit(200);
    if (error) throw error;
    return json({ templates: data });
  } catch (err) { return handleError(err); }
}

export async function POST(req: Request) {
  try {
    const { db, user } = await requireUser(req);
    const b = await readJsonLimited(req, 256 * 1024) as Record<string, unknown>;
    const name = String(b.name || '').trim().slice(0, 120);
    const method = String(b.method || 'GET').toUpperCase();
    const url = String(b.url || '');
    if (!name) throw new HttpError(400, 'Template name is required.');
    if (!/^[A-Z]{1,12}$/.test(method)) throw new HttpError(400, 'Invalid HTTP method.');
    try { new URL(url); } catch { throw new HttpError(400, 'Template URL must be absolute.'); }
    const headers = Array.isArray(b.headers) ? b.headers.slice(0, 50).map((h: any) => ({
      key: String(h?.key ?? '').slice(0, 200),
      // Templates never store secrets: anything sensitive is kept as a placeholder.
      value: String(h?.value ?? '').slice(0, 4000),
      enabled: h?.enabled !== false,
    })) : [];
    const { createAgentCore } = await import('@/lib/agent-core.js');
    const core = createAgentCore();
    const safeHeaders = headers.map((h) => ({ ...h, value: core.isSensitiveKey(h.key) ? (core.redactHeaders({ [h.key]: h.value })[h.key.toLowerCase()]) : core.scrubString(h.value) }));
    const body = core.redactBody(String(b.body ?? ''), 'application/json') ?? '';
    const { data, error } = await db.from('request_templates')
      .insert({ user_id: user.id, name, method, url: core.redactUrl(url), headers: safeHeaders, body }).select('*').single();
    if (error) throw error;
    return json({ template: data }, 201);
  } catch (err) { return handleError(err); }
}

export async function DELETE(req: Request) {
  try {
    const { db } = await requireUser(req);
    const id = new URL(req.url).searchParams.get('id');
    if (!id) throw new HttpError(400, 'Missing template id.');
    const { error } = await db.from('request_templates').delete().eq('id', id);
    if (error) throw error;
    return json({ ok: true });
  } catch (err) { return handleError(err); }
}
