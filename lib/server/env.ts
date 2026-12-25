import 'server-only';

export class ConfigError extends Error {}

function read(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

function clampInt(v: string | undefined, d: number, min: number, max: number) {
  const n = v ? parseInt(v, 10) : d;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
}

export const env = {
  supabaseUrl: () => read('NEXT_PUBLIC_SUPABASE_URL'),
  anonKey: () => read('NEXT_PUBLIC_SUPABASE_ANON_KEY'),
  serviceRoleKey: () => read('SUPABASE_SERVICE_ROLE_KEY'),
  tokenSecret: () => read('CAPTURE_TOKEN_SECRET'),
  appUrl: () => read('NEXT_PUBLIC_APP_URL'),
  maxBodyBytes: () => clampInt(read('CAPTURE_MAX_BODY_BYTES'), 65536, 1024, 1024 * 1024),
  rateLimitPerMin: () => clampInt(read('CAPTURE_RATE_LIMIT_PER_MIN'), 600, 10, 100000),
};

export function requireEnv(...names: ('supabase' | 'service' | 'token')[]) {
  const missing: string[] = [];
  for (const n of names) {
    if (n === 'supabase') {
      if (!env.supabaseUrl()) missing.push('NEXT_PUBLIC_SUPABASE_URL');
      if (!env.anonKey()) missing.push('NEXT_PUBLIC_SUPABASE_ANON_KEY');
    }
    if (n === 'service' && !env.serviceRoleKey()) missing.push('SUPABASE_SERVICE_ROLE_KEY');
    if (n === 'token') {
      const s = env.tokenSecret();
      if (!s) missing.push('CAPTURE_TOKEN_SECRET');
      else if (s.length < 32) throw new ConfigError('CAPTURE_TOKEN_SECRET must be at least 32 characters. Generate one with: openssl rand -base64 48');
    }
  }
  if (missing.length) throw new ConfigError(`Cloud mode is not configured. Missing environment variable(s): ${missing.join(', ')}. See README → Environment variables. Local-only mode works without them.`);
}
