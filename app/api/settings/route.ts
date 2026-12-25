import { DEFAULT_SETTINGS } from '@/lib/types';
import { HttpError, handleError, json, readJsonLimited } from '@/lib/server/http';
import { requireUser } from '@/lib/server/supabase';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const { db } = await requireUser(req);
    const { data, error } = await db.from('inspector_settings').select('max_requests,retention_days,capture_scope,max_body_bytes').maybeSingle();
    if (error) throw error;
    return json({ settings: data ?? DEFAULT_SETTINGS });
  } catch (err) { return handleError(err); }
}

export async function PUT(req: Request) {
  try {
    const { db, user } = await requireUser(req);
    const b = await readJsonLimited(req, 2048) as Record<string, unknown>;
    const n = (k: string, min: number, max: number, d: number) => {
      const v = Number(b[k] ?? d);
      if (!Number.isInteger(v) || v < min || v > max) throw new HttpError(400, `${k} must be an integer between ${min} and ${max}.`);
      return v;
    };
    const settings = {
      user_id: user.id,
      max_requests: n('max_requests', 50, 20000, DEFAULT_SETTINGS.max_requests),
      retention_days: n('retention_days', 1, 90, DEFAULT_SETTINGS.retention_days),
      max_body_bytes: n('max_body_bytes', 1024, 1048576, DEFAULT_SETTINGS.max_body_bytes),
      capture_scope: b.capture_scope === 'all' ? 'all' : 'supabase',
      updated_at: new Date().toISOString(),
    };
    const { error } = await db.from('inspector_settings').upsert(settings);
    if (error) throw error;
    const { user_id, updated_at, ...rest } = settings;
    return json({ settings: rest });
  } catch (err) { return handleError(err); }
}
