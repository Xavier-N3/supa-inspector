import { clampInt, handleError, json } from '@/lib/server/http';
import { rowToEntry, SUMMARY_COLUMNS } from '@/lib/server/rows';
import { requireUser } from '@/lib/server/supabase';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const { db } = await requireUser(req);
    const p = new URL(req.url).searchParams;
    const limit = clampInt(p.get('limit'), 500, 1, 5000);
    let q = db.from('captured_requests').select(SUMMARY_COLUMNS).order('created_at', { ascending: false }).limit(limit);
    const since = p.get('since');
    if (since) q = q.gt('created_at', since);
    const api = p.get('api');
    if (api) q = q.eq('api_type', api);
    if (p.get('pinned') === '1') q = q.eq('pinned', true);
    const search = p.get('q');
    if (search) q = q.ilike('url', `%${search.replace(/[%_\\]/g, (m) => '\\' + m)}%`);
    const { data, error } = await q;
    if (error) throw error;
    const rows = data ?? [];
    return json({
      entries: rows.map((r) => rowToEntry(r, false)),
      cursor: rows.length ? (rows[0] as any).created_at : since,
    });
  } catch (err) { return handleError(err); }
}

export async function DELETE(req: Request) {
  try {
    const { db, user } = await requireUser(req);
    const all = new URL(req.url).searchParams.get('all') === '1';
    let q = db.from('captured_requests').delete().eq('user_id', user.id);
    if (!all) q = q.eq('pinned', false);
    const { error } = await q;
    if (error) throw error;
    return json({ ok: true });
  } catch (err) { return handleError(err); }
}
