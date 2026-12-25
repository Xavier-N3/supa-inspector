import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { env, requireEnv } from './env';

export interface TokenPayload { sid: string; uid: string; exp: number; v: 1 }

const PREFIX = 'si1';

function sign(data: string) {
  requireEnv('token');
  return createHmac('sha256', env.tokenSecret()!).update(data).digest('base64url');
}

export function createToken(p: Omit<TokenPayload, 'v'>): string {
  const body = Buffer.from(JSON.stringify({ ...p, v: 1 })).toString('base64url');
  return `${PREFIX}.${body}.${sign(`${PREFIX}.${body}`)}`;
}

export type VerifyResult = { ok: true; payload: TokenPayload } | { ok: false; reason: string };

export function verifyToken(token: string | null | undefined): VerifyResult {
  if (!token) return { ok: false, reason: 'Missing connection token.' };
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX) return { ok: false, reason: 'Malformed connection token.' };
  const expected = Buffer.from(sign(`${parts[0]}.${parts[1]}`));
  const given = Buffer.from(parts[2]);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: 'Invalid connection token signature.' };
  let payload: TokenPayload;
  try { payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); } catch { return { ok: false, reason: 'Malformed connection token.' }; }
  if (payload.v !== 1 || !payload.sid || !payload.uid) return { ok: false, reason: 'Malformed connection token.' };
  if (Date.now() > payload.exp) return { ok: false, reason: 'Connection token expired.' };
  return { ok: true, payload };
}
