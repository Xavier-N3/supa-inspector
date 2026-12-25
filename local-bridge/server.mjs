#!/usr/bin/env node

import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createAgentCore } from '../lib/agent-core.js';
import { AGENT_CONFIG_PLACEHOLDER, AGENT_TEMPLATE } from '../lib/generated/agent-template.js';

const PORT = Number(process.env.BRIDGE_PORT || 8787);
const HOST = '127.0.0.1';
const MAX_REQUESTS = Math.max(50, Math.min(20000, Number(process.env.BRIDGE_MAX_REQUESTS || 500)));
const MAX_BODY = Math.max(1024, Number(process.env.CAPTURE_MAX_BODY_BYTES || 65536));
const MAX_PAYLOAD = (MAX_BODY * 2 + 16384) * 50;
const TOKEN = process.env.BRIDGE_TOKEN && process.env.BRIDGE_TOKEN.length >= 16
  ? process.env.BRIDGE_TOKEN
  : randomBytes(18).toString('base64url');

const core = createAgentCore();
const buffer = [];
const clients = new Set();
const ids = new Set();

function cors(req) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, x-supa-inspector-token',
    ...(req.headers['access-control-request-private-network'] ? { 'Access-Control-Allow-Private-Network': 'true' } : {}),
    'Cache-Control': 'no-store',
  };
}

function send(req, res, status, body, headers = {}) {
  const isJs = typeof body === 'string';
  res.writeHead(status, { ...cors(req), 'Content-Type': isJs ? 'application/javascript; charset=utf-8' : 'application/json', ...headers });
  res.end(isJs ? body : JSON.stringify(body));
}

function tokenOk(given) {
  if (!given) return false;
  const a = Buffer.from(String(given)), b = Buffer.from(TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_PAYLOAD) { reject(Object.assign(new Error('Payload too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function push(entries) {
  const accepted = [];
  for (const raw of entries) {
    const e = core.sanitizeEntry(raw, { maxBody: MAX_BODY });
    if (e.id && ids.has(e.id)) continue;
    if (e.id) ids.add(e.id);
    buffer.push(e); accepted.push(e);
  }
  while (buffer.length > MAX_REQUESTS) { const old = buffer.shift(); if (old.id) ids.delete(old.id); }
  if (accepted.length) {
    const msg = `event: entries\ndata: ${JSON.stringify(accepted)}\n\n`;
    for (const c of clients) c.write(msg);
  }
  return accepted.length;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  const hostHeader = String(req.headers.host || '').replace(/:\d+$/, '');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostHeader)) return send(req, res, 421, { error: 'Misdirected request' });

  try {
    if (req.method === 'OPTIONS') { res.writeHead(204, cors(req)); return res.end(); }
    if (url.pathname === '/health') return send(req, res, 200, { ok: true, name: 'supa-inspector-bridge', buffered: buffer.length, max: MAX_REQUESTS, clients: clients.size });

    const token = req.headers['x-supa-inspector-token'] || url.searchParams.get('token');

    if (url.pathname === '/agent.js' && req.method === 'GET') {
      if (!tokenOk(token)) return send(req, res, 200, `alert(${JSON.stringify('Supa Inspector: invalid local bridge token. Copy a fresh bookmarklet from the dashboard → Connection → Local bridge.')});`);
      const cfg = { mode: 'local', endpoint: `http://${HOST}:${PORT}/capture`, token: TOKEN, scope: url.searchParams.get('scope') === 'all' ? 'all' : 'supabase', maxBodyBytes: MAX_BODY };
      return send(req, res, 200, AGENT_TEMPLATE.replace(AGENT_CONFIG_PLACEHOLDER, () => JSON.stringify(cfg).replace(/</g, '\\u003c')), { 'Cross-Origin-Resource-Policy': 'cross-origin' });
    }

    if (!tokenOk(token)) return send(req, res, 401, { error: 'Invalid or missing bridge token. Use the token printed when the bridge started.' });

    if (url.pathname === '/capture' && req.method === 'POST') {
      let body;
      try { body = JSON.parse(await readBody(req)); } catch (e) { return send(req, res, e.status || 400, { error: e.status ? e.message : 'Malformed JSON body.' }); }
      if (!body || !Array.isArray(body.entries)) return send(req, res, 400, { error: 'Expected { "entries": [...] }.' });
      if (body.entries.length > 50) return send(req, res, 413, { error: 'At most 50 entries per batch.' });
      return send(req, res, 200, { accepted: push(body.entries) });
    }

    if (url.pathname === '/events' && req.method === 'GET') {
      res.writeHead(200, { ...cors(req), 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
      res.write(`event: hello\ndata: ${JSON.stringify({ max: MAX_REQUESTS })}\n\n`);
      if (buffer.length) res.write(`event: entries\ndata: ${JSON.stringify(buffer)}\n\n`);
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 20000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return;
    }

    if (url.pathname === '/requests') {
      if (req.method === 'GET') return send(req, res, 200, { entries: buffer });
      if (req.method === 'DELETE') {
        buffer.length = 0; ids.clear();
        for (const c of clients) c.write('event: cleared\ndata: {}\n\n');
        return send(req, res, 200, { ok: true });
      }
    }
    return send(req, res, 404, { error: 'Not found' });
  } catch (err) {
    console.error('[bridge]', err);
    return send(req, res, 500, { error: 'Bridge error' });
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') console.error(`\n  Port ${PORT} is in use. Start with BRIDGE_PORT=8788 npm run bridge\n`);
  else console.error(err);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`
  Supa Inspector local bridge
  ───────────────────────────
  URL     http://${HOST}:${PORT}
  Token   ${TOKEN}
  Buffer  ${MAX_REQUESTS} requests, in memory only

  Paste the URL and token into the dashboard → Connection → Local bridge.
  Set BRIDGE_TOKEN to keep the same token across restarts.
`);
});
