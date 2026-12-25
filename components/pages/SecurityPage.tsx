'use client';
import { useMemo, useState } from 'react';
import { core } from '@/lib/client/core';
import { useStore } from '@/lib/client/store';
import { MetadataSql } from '../db/DatabaseViews';
import { Val } from '../ui';

const SAMPLE = `{
  "email": "dev@example.com",
  "password": "hunter2",
  "access_token": "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYXV0aGVudGljYXRlZCJ9.c2lnbmF0dXJl",
  "refresh_token": "v1.MRjcyNmFkZWQ",
  "note": "key sb_secret_abc123def456ghi789"
}`;

export function SecurityPage() {
  const source = useStore((s) => s.source);
  const settings = useStore((s) => s.settings);
  const [input, setInput] = useState(SAMPLE);
  const out = useMemo(() => {
    const ctx = core.newCtx();
    const r = core.redactBody(input, undefined, ctx) ?? '';
    let pretty = r; try { pretty = JSON.stringify(JSON.parse(r), null, 2); } catch { }
    return { text: pretty, count: ctx.count, flags: Object.keys(ctx.flags) };
  }, [input]);

  return (
    <div className="pane-body"><div className="doc">
      <h1>Security &amp; privacy</h1>
      <p>Supa Inspector is for applications you own or are authorized to test. It observes what your own browser already sends and receives. It never bypasses authentication or Row Level Security.</p>

      <h2>What is captured</h2>
      <p>For each matching <code>fetch</code>, <code>XMLHttpRequest</code> and Supabase Realtime WebSocket in the target tab: method, URL, status, timing, request and response headers, and text bodies up to <strong>{Math.round(settings.max_body_bytes / 1024)} KB</strong>. Binary bodies, file uploads and streams are summarized, not captured. By default only Supabase endpoints (<code>/rest/v1</code>, <code>/auth/v1</code>, <code>/storage/v1</code>, <code>/realtime/v1</code>, <code>/functions/v1</code>, <code>/graphql/v1</code>) are captured.</p>

      <h2>What is redacted</h2>
      <p>Redaction runs <strong>inside the target page, before anything is sent</strong>, and again on every server and in this dashboard. The same code (<code>lib/agent-core.js</code>) is used everywhere.</p>
      <ul>
        <li><strong>Headers and JSON keys:</strong> Authorization, Cookie, Set-Cookie, apikey, service_role, access_token, refresh_token, id/provider tokens, password, secret, private_key, client_secret, session, code_verifier, and any key ending in <code>_token</code>.</li>
        <li><strong>Values anywhere:</strong> JWTs, <code>sb_secret_</code>/<code>sb_publishable_</code> keys, Bearer/Basic credentials, PEM private keys, and common vendor secrets (Stripe, AWS, GitHub, Slack, Google).</li>
        <li><strong>URLs:</strong> sensitive query parameters, OAuth fragments (<code>#access_token=…</code>) and <code>user:password@</code>.</li>
        <li>JWTs are replaced with <code>[REDACTED:jwt role=…]</code> so you can still tell anon from authenticated requests. A <code>service_role</code> key sent from the browser is flagged as a critical finding.</li>
      </ul>

      <h2>Try the redactor</h2>
      <div className="row" style={{ alignItems: 'stretch', gap: 10 }}>
        <textarea className="textarea grow" rows={9} value={input} onChange={(e) => setInput(e.target.value)} aria-label="Text to redact" spellCheck={false} />
        <pre className="sql grow" style={{ margin: 0 }} aria-label="Redacted output"><Val v={out.text} /></pre>
      </div>
      <p className="faint">{out.count} value{out.count === 1 ? '' : 's'} redacted{out.flags.length ? ` · flags: ${out.flags.join(', ')}` : ''}. Runs entirely in this tab.</p>

      <h2>Where data goes and how long it stays</h2>
      <table>
        <thead><tr><th>Mode</th><th>Leaves the machine?</th><th>Stored</th><th>Retention</th></tr></thead>
        <tbody>
          <tr><td>Extension {source === 'extension' && '(active)'}</td><td>No — target tab → extension → this tab</td><td>Memory of this tab</td><td>Until reload; max {settings.max_requests} requests</td></tr>
          <tr><td>Local bridge {source === 'local' && '(active)'}</td><td>No — loopback 127.0.0.1 only</td><td>Bridge process memory</td><td>Until the bridge stops; ring buffer</td></tr>
          <tr><td>Cloud {source === 'cloud' && '(active)'}</td><td>Yes — to this deployment and its Supabase project, already redacted</td><td><code>captured_requests</code>, protected by RLS (only you can read your rows)</td><td>Newest {settings.max_requests} unpinned, max {settings.retention_days} days</td></tr>
        </tbody>
      </table>

      <h2>Which credentials are used</h2>
      <ul>
        <li><strong>Capture</strong> uses a short-lived, HMAC-signed connection token (cloud), a loopback pairing token (local), or no token (extension). Tokens are write-only: they can submit captures and nothing else. Cloud tokens expire in 1–72 hours and can be revoked.</li>
        <li><strong>Database explorer</strong> uses the anon/publishable key and optional user access token you paste, kept in this tab&rsquo;s sessionStorage. They are sent only to the project URL you entered. Service-role and secret keys are refused.</li>
        <li><strong>Replay from the dashboard</strong> fills redacted headers only from those explorer credentials, and only for the same origin. Otherwise they are omitted.</li>
        <li><strong>Replay in the target tab</strong> (extension) reuses the Authorization/apikey that page itself last sent to the same origin. Those values stay inside the page; the dashboard never sees them.</li>
        <li>The inspector server&rsquo;s own <code>SUPABASE_SERVICE_ROLE_KEY</code> is server-only and used solely to insert verified captures.</li>
      </ul>

      <h2 id="metadata">Metadata helper (optional)</h2>
      <p>Supabase&rsquo;s REST API doesn&rsquo;t expose indexes, table kinds or RLS policies. If you want those in the Schema and RLS views, run this read-only function in the project you&rsquo;re inspecting.</p>
      <MetadataSql />
    </div></div>
  );
}
