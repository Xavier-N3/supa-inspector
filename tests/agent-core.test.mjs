import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAgentCore } from '../lib/agent-core.js';

const core = createAgentCore();
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (claims) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}.c2lnbmF0dXJlc2lnbmF0dXJl`;
const anon = jwt({ role: 'anon', iss: 'supabase', ref: 'abcdefghijklmnopqrst' });
const service = jwt({ role: 'service_role', iss: 'supabase' });
const user = jwt({ role: 'authenticated', sub: '5b0e...', email: 'dev@example.com' });

test('redacts sensitive headers but keeps role hint', () => {
  const ctx = core.newCtx();
  const h = core.redactHeaders({ Authorization: `Bearer ${user}`, apikey: anon, Cookie: 'sb=abc', 'Content-Type': 'application/json', Prefer: 'return=representation' }, ctx);
  assert.equal(h.authorization, 'Bearer [REDACTED:jwt role=authenticated]');
  assert.equal(h.apikey, '[REDACTED:jwt role=anon]');
  assert.equal(h.cookie, '[REDACTED]');
  assert.equal(h['content-type'], 'application/json');
  assert.equal(h.prefer, 'return=representation');
  assert.ok(!JSON.stringify(h).includes(user.split('.')[1]));
});

test('flags service_role keys', () => {
  const ctx = core.newCtx();
  core.redactHeaders({ apikey: service }, ctx);
  assert.equal(ctx.flags.service_role_key, true);
  const e = core.sanitizeEntry({ url: 'https://abcdefghijklmnopqrst.supabase.co/rest/v1/users', requestHeaders: { Authorization: 'Bearer ' + service } });
  assert.ok(e.flags.includes('service_role_key'));
});

test('redacts JSON bodies deeply', () => {
  const body = JSON.stringify({ email: 'a@b.c', password: 'hunter2', nested: { refresh_token: 'r1', list: [{ client_secret: 'x' }], note: 'key ' + anon }, token_type: 'bearer' });
  const out = JSON.parse(core.redactBody(body, 'application/json', core.newCtx()));
  assert.equal(out.password, '[REDACTED]');
  assert.equal(out.nested.refresh_token, '[REDACTED]');
  assert.equal(out.nested.list[0].client_secret, '[REDACTED]');
  assert.equal(out.nested.note, 'key [REDACTED:jwt role=anon]');
  assert.equal(out.token_type, 'bearer');
  assert.equal(out.email, 'a@b.c');
});

test('redacts auth token responses', () => {
  const body = JSON.stringify({ access_token: user, refresh_token: 'abc', expires_in: 3600, user: { id: 'u1' } });
  const out = JSON.parse(core.redactBody(body, 'application/json', core.newCtx()));
  assert.equal(out.access_token, '[REDACTED:jwt role=authenticated]');
  assert.equal(out.refresh_token, '[REDACTED]');
  assert.equal(out.expires_in, 3600);
  assert.equal(out.user.id, 'u1');
});

test('redacts urls: query, fragment, userinfo', () => {
  assert.equal(
    core.redactUrl(`wss://abcdefghijklmnopqrst.supabase.co/realtime/v1/websocket?apikey=${anon}&vsn=1.0.0`),
    'wss://abcdefghijklmnopqrst.supabase.co/realtime/v1/websocket?apikey=[REDACTED:jwt role=anon]&vsn=1.0.0');
  assert.equal(core.redactUrl('https://app.dev/cb#access_token=zzz&type=recovery'), 'https://app.dev/cb#access_token=[REDACTED]&type=recovery');
  assert.equal(core.redactUrl('https://u:p@host.dev/x'), 'https://[REDACTED]@host.dev/x');
});

test('form-encoded and plain text bodies', () => {
  assert.equal(core.redactBody('grant_type=password&password=hunter2&email=a%40b.c', 'application/x-www-form-urlencoded'), 'grant_type=password&password=[REDACTED]&email=a%40b.c');
  assert.match(core.redactBody('-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----', 'text/plain'), /\[REDACTED:private_key\]/);
  assert.equal(core.redactBody('use sb_secret_abcdefghijklmnop now'), 'use [REDACTED:sb_secret] now');
});

test('classifies supabase traffic', () => {
  const c = (u) => core.classify(u);
  assert.equal(c('https://abcdefghijklmnopqrst.supabase.co/rest/v1/users?select=*').apiType, 'rest');
  assert.equal(c('https://abcdefghijklmnopqrst.supabase.co/rest/v1/users').resource, 'users');
  assert.equal(c('https://abcdefghijklmnopqrst.supabase.co/rest/v1/rpc/get_feed').apiType, 'rpc');
  assert.equal(c('https://abcdefghijklmnopqrst.supabase.co/rest/v1/rpc/get_feed').resource, 'get_feed');
  assert.equal(c('https://abcdefghijklmnopqrst.supabase.co/auth/v1/token?grant_type=password').apiType, 'auth');
  assert.equal(c('https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/avatars/a.png').resource, 'avatars');
  assert.equal(c('wss://abcdefghijklmnopqrst.supabase.co/realtime/v1/websocket').apiType, 'realtime');
  assert.equal(c('wss://abcdefghijklmnopqrst.supabase.co/realtime/v1/websocket').projectUrl, 'https://abcdefghijklmnopqrst.supabase.co');
  assert.equal(c('https://abcdefghijklmnopqrst.supabase.co/functions/v1/hello').resource, 'hello');
  assert.equal(c('http://localhost:54321/rest/v1/posts').projectRef, null);
  assert.equal(c('https://api.example.com/users'), null);
});

test('sanitizeEntry is idempotent and bounded', () => {
  const raw = { url: 'https://abcdefghijklmnopqrst.supabase.co/rest/v1/x', method: 'post', requestBody: JSON.stringify({ password: 'p' }), responseBody: 'x'.repeat(100), requestHeaders: { apikey: anon } };
  const a = core.sanitizeEntry(raw, { maxBody: 10 });
  const b = core.sanitizeEntry(a, { maxBody: 10 });
  assert.equal(a.method, 'POST');
  assert.equal(a.responseBody.length, 10);
  assert.ok(a.responseBodyTruncated);
  assert.deepEqual(b.requestHeaders, a.requestHeaders);
  assert.equal(b.requestBody, a.requestBody);
});
