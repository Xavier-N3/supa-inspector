import { env } from '@/lib/server/env';
import { json } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

// Reports which features are configured. Never returns secret values.
export function GET() {
  const secret = env.tokenSecret();
  return json({
    ok: true,
    cloud: {
      supabase: !!(env.supabaseUrl() && env.anonKey()),
      serviceRole: !!env.serviceRoleKey(),
      tokenSecret: !!secret && secret.length >= 32,
    },
    maxBodyBytes: env.maxBodyBytes(),
  });
}
