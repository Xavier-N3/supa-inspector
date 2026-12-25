import { AGENT_CONFIG_PLACEHOLDER, AGENT_TEMPLATE } from '@/lib/generated/agent-template.js';
import { env } from '@/lib/server/env';
import { adminClient } from '@/lib/server/supabase';
import { verifyToken } from '@/lib/server/token';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const JS_HEADERS = {
  'Content-Type': 'application/javascript; charset=utf-8',
  'Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'X-Content-Type-Options': 'nosniff',
};

function failure(message: string) {
  const msg = JSON.stringify(`Supa Inspector: ${message}`);
  return new Response(`console.warn(${msg});alert(${msg});`, { status: 200, headers: JS_HEADERS });
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const v = verifyToken(url.searchParams.get('t'));
    if (!v.ok) return failure(`${v.reason} Open the dashboard → Connection and create a new bookmarklet.`);

    const db = adminClient();
    const { data: session } = await db.from('capture_sessions').select('revoked_at, expires_at').eq('id', v.payload.sid).maybeSingle();
    if (!session || session.revoked_at) return failure('This connection was revoked. Create a new bookmarklet in the dashboard.');
    const { data: settings } = await db.from('inspector_settings').select('capture_scope, max_body_bytes').eq('user_id', v.payload.uid).maybeSingle();

    const origin = env.appUrl()?.replace(/\/$/, '') || url.origin;
    const cfg = {
      mode: 'cloud',
      endpoint: `${origin}/api/capture`,
      token: url.searchParams.get('t'),
      scope: settings?.capture_scope ?? 'supabase',
      maxBodyBytes: Math.min(settings?.max_body_bytes ?? env.maxBodyBytes(), env.maxBodyBytes()),
    };
    // JSON is valid JS; escape "<" so the config can never close a script tag.
    const cfgJs = JSON.stringify(cfg).replace(/</g, '\\u003c');
    return new Response(AGENT_TEMPLATE.replace(AGENT_CONFIG_PLACEHOLDER, () => cfgJs), { status: 200, headers: JS_HEADERS });
  } catch (err) {
    console.error('[supa-inspector] agent.js', err);
    return failure('The dashboard is not fully configured for cloud mode (see /api/health). Local mode still works.');
  }
}
