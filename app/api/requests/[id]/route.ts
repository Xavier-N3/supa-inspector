import { HttpError, handleError, json, readJsonLimited } from '@/lib/server/http';
import { rowToEntry } from '@/lib/server/rows';
import { requireUser } from '@/lib/server/supabase';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
const UUID = /^[0-9a-f-]{36}$/i;

async function idFrom(ctx: Ctx) {
  const { id } = await ctx.params;
  if (!UUID.test(id)) throw new HttpError(400, 'Invalid request id.');
  return id;
}

export async function GET(req: Request, ctx: Ctx) {
  try {
    const { db } = await requireUser(req);
    const { data, error } = await db.from('captured_requests').select('*').eq('id', await idFrom(ctx)).maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, 'Request not found. It may have been pruned by the retention limit.');
    return json({ entry: rowToEntry(data, true) });
  } catch (err) { return handleError(err); }
}

export async function PATCH(req: Request, ctx: Ctx) {
  try {
    const { db } = await requireUser(req);
    const body = await readJsonLimited(req, 1024) as { pinned?: unknown };
    if (typeof body.pinned !== 'boolean') throw new HttpError(400, 'Only { "pinned": boolean } can be updated.');
    const { error } = await db.from('captured_requests').update({ pinned: body.pinned }).eq('id', await idFrom(ctx));
    if (error) throw error;
    return json({ ok: true });
  } catch (err) { return handleError(err); }
}

export async function DELETE(req: Request, ctx: Ctx) {
  try {
    const { db } = await requireUser(req);
    const { error } = await db.from('captured_requests').delete().eq('id', await idFrom(ctx));
    if (error) throw error;
    return json({ ok: true });
  } catch (err) { return handleError(err); }
}
