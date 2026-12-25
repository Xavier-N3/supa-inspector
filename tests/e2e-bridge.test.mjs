import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { AGENT_TEMPLATE, AGENT_CONFIG_PLACEHOLDER } from '../lib/generated/agent-template.js';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const USER_JWT = `${b64({ alg: 'HS256' })}.${b64({ role: 'authenticated', sub: 'u' })}.sigsigsigsig`;
const ANON = `${b64({ alg: 'HS256' })}.${b64({ role: 'anon' })}.sigsigsigsig`;

test('agent captures, redacts, and ships to the local bridge', async (t) => {
  const api = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => body += c); req.on('end', () => {
      res.writeHead(req.url.startsWith('/auth') ? 200 : 201, { 'content-type': 'application/json', 'set-cookie': 'sb=secret' });
      res.end(req.url.startsWith('/auth')
        ? JSON.stringify({ access_token: USER_JWT, refresh_token: 'rt-123', token_type: 'bearer', user: { id: 'u1' } })
        : JSON.stringify([{ id: 1, username: 'test' }]));
    });
  }).listen(0, '127.0.0.1');
  await new Promise((r) => api.once('listening', r));
  const apiUrl = `http://127.0.0.1:${api.address().port}`;

  const bridge = spawn(process.execPath, ['local-bridge/server.mjs'], { env: { ...process.env, BRIDGE_PORT: '18787', BRIDGE_TOKEN: 'test-token-1234567890' } });
  t.after(() => { bridge.kill(); api.close(); });
  await new Promise((r) => bridge.stdout.on('data', (d) => String(d).includes('Token') && r()));

  globalThis.window = globalThis;
  globalThis.location = { href: 'http://app.local/', origin: 'http://app.local' };
  globalThis.addEventListener ??= () => {};
  globalThis.postMessage ??= () => {};
  const cfg = { mode: 'local', endpoint: 'http://127.0.0.1:18787/capture', token: 'test-token-1234567890', badge: false };
  new Function(AGENT_TEMPLATE.replace(AGENT_CONFIG_PLACEHOLDER, () => JSON.stringify(cfg)))();
  assert.ok(globalThis.__SUPA_INSPECTOR__);

  await (await fetch(`${apiUrl}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@b.c', password: 'hunter2' }) })).json();
  const rows = await (await fetch(`${apiUrl}/rest/v1/users?select=*`, { method: 'POST', headers: { apikey: ANON, Authorization: `Bearer ${USER_JWT}`, Prefer: 'return=representation' }, body: JSON.stringify({ username: 'test' }) })).json();
  assert.equal(rows[0].username, 'test', 'page still receives the real response');
  await fetch('https://example.invalid/not-supabase').catch(() => {});

  await new Promise((r) => setTimeout(r, 1500));
  const { entries } = await (await fetch('http://127.0.0.1:18787/requests', { headers: { 'x-supa-inspector-token': 'test-token-1234567890' } })).json();
  const auth = entries.find((e) => e.supabase?.apiType === 'auth');
  const rest = entries.find((e) => e.supabase?.apiType === 'rest');
  assert.equal(entries.length, 2, 'non-Supabase traffic is not captured by default');
  assert.equal(auth.status, 200);
  assert.equal(JSON.parse(auth.requestBody).password, '[REDACTED]');
  assert.equal(JSON.parse(auth.responseBody).access_token, '[REDACTED:jwt role=authenticated]');
  assert.equal(JSON.parse(auth.responseBody).refresh_token, '[REDACTED]');
  assert.equal(auth.responseHeaders['set-cookie'], '[REDACTED]');
  assert.equal(rest.status, 201);
  assert.equal(rest.method, 'POST');
  assert.equal(rest.supabase.resource, 'users');
  assert.equal(rest.requestHeaders.authorization, 'Bearer [REDACTED:jwt role=authenticated]');
  assert.equal(rest.requestHeaders.apikey, '[REDACTED:jwt role=anon]');
  assert.equal(rest.requestHeaders.prefer, 'return=representation');
  assert.ok(rest.durationMs > 0);
  const all = JSON.stringify(entries);
  assert.ok(!all.includes('hunter2') && !all.includes('rt-123') && !all.includes(USER_JWT.split('.')[1]), 'no raw secrets anywhere');

  const bad = await fetch('http://127.0.0.1:18787/requests?token=wrong');
  assert.equal(bad.status, 401);
});
