'use client';
import { useEffect, useState } from 'react';
import { bridgeConfig, extensionSource, saveBridgeConfig, switchSource } from '@/lib/client/sources';
import { toast, useStore, type LiveSource } from '@/lib/client/store';
import { api, cloudConfigured } from '@/lib/client/supabase';
import { Banner } from '../ui';
import { BookmarkletLink } from './Bookmarklet';

interface Session { id: string; name: string; created_at: string; expires_at: string; revoked_at: string | null; last_seen_at: string | null; last_origin: string | null; request_count: number }

function ModeHead({ kind, title, desc }: { kind: LiveSource; title: string; desc: string }) {
  const source = useStore((s) => s.source);
  const conn = useStore((s) => s.connection);
  const active = source === kind;
  return (
    <>
      <div className="card-head">
        {active && <span className={`dot ${conn.state}`} />}
        <h3>{title}</h3>
        {active ? <span className="chip ok">active</span> : null}
        <span className="grow" />
        {!active && <button className="btn" onClick={() => switchSource(kind)}>Use {title.toLowerCase()}</button>}
      </div>
      <p style={{ margin: '0 0 8px' }}>{desc}</p>
      {active && conn.message && <Banner kind={conn.state === 'connected' ? 'ok' : conn.state === 'connecting' ? 'info' : 'error'}>{conn.message}</Banner>}
    </>
  );
}

export function ConnectionPage() {
  useStore((s) => s.targetsTick);
  return (
    <div className="pane-body"><div className="doc">
      <h1>Connection</h1>
      <p>Choose how the target tab reaches Supa Inspector. Every mode redacts credentials inside the target page before anything is sent, and only captures Supabase traffic unless you change the capture scope in Settings.</p>

      <div className="card">
        <ModeHead kind="extension" title="Extension" desc="Recommended. Works on pages with strict Content-Security-Policy, captures from page load, and sends data straight to this tab — nothing goes to a server." />
        {extensionSource?.targets?.length ? (
          <table><thead><tr><th>Tab</th><th>Capture</th></tr></thead>
            <tbody>{extensionSource.targets.map((t) => <tr key={t.tabId}><td className="mono ellipsis" style={{ maxWidth: 480 }}>{t.title} <span className="faint">{t.url}</span></td><td>{t.enabled ? <span className="chip ok">on</span> : <span className="chip">off</span>}</td></tr>)}</tbody></table>
        ) : null}
        <ol className="steps">
          <li>Open <code>chrome://extensions</code>, enable <strong>Developer mode</strong>, click <strong>Load unpacked</strong> and choose the repo&rsquo;s <code>extension/</code> folder.</li>
          <li>Open this dashboard, click the extension icon, then <strong>Connect this dashboard</strong>.</li>
          <li>Switch to your app&rsquo;s tab, open the popup again, and turn <strong>Capture</strong> on for that tab. Reload the app to capture from the first request.</li>
        </ol>
      </div>

      <CloudCard />
      <LocalCard />
    </div></div>
  );
}

function CloudCard() {
  const userEmail = useStore((s) => s.userEmail);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [created, setCreated] = useState<{ agentUrl: string; expiresAt: string } | null>(null);
  const [ttl, setTtl] = useState(8);
  const [name, setName] = useState('Bookmarklet');
  const [error, setError] = useState<string | null>(null);
  const load = () => api<{ sessions: Session[] }>('/api/sessions').then((r) => setSessions(r.sessions), (e) => setError(e.message));
  useEffect(() => { if (userEmail) load(); }, [userEmail]);

  return (
    <div className="card">
      <ModeHead kind="cloud" title="Cloud" desc="The bookmarklet sends redacted requests to this deployment's /api/capture, authenticated with a short-lived connection token. History is stored in your inspector Supabase project and survives reloads." />
      {!cloudConfigured() ? <Banner kind="warn">Cloud mode is not configured on this deployment. Set the environment variables listed in the README, or use the extension or local bridge.</Banner>
        : !userEmail ? <Banner><span><a href="/login">Sign in</a> to create a bookmarklet. Tokens are tied to your account and expire automatically.</span></Banner>
        : (
          <>
            {error && <Banner kind="error">{error}</Banner>}
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} aria-label="Connection name" style={{ width: 180 }} />
              <select className="select" value={ttl} onChange={(e) => setTtl(Number(e.target.value))} aria-label="Expires after">
                {[1, 8, 24, 72].map((h) => <option key={h} value={h}>Expires in {h} h</option>)}
              </select>
              <button className="btn primary" onClick={async () => {
                setError(null);
                try {
                  const r = await api<{ agentUrl: string; session: Session }>('/api/sessions', { method: 'POST', body: JSON.stringify({ name, ttlHours: ttl }) });
                  setCreated({ agentUrl: r.agentUrl, expiresAt: r.session.expires_at }); load();
                } catch (e) { setError((e as Error).message); }
              }}>Create bookmarklet</button>
            </div>
            {created && (
              <div className="stack" style={{ margin: '12px 0' }}>
                <span>Drag this button to your bookmarks bar:</span>
                <div><BookmarkletLink agentUrl={created.agentUrl} /></div>
                <span className="faint">Valid until {new Date(created.expiresAt).toLocaleString()}. The token is shown once and never stored; revoke it below if it leaks.</span>
              </div>
            )}
            {sessions.length > 0 && (
              <table>
                <thead><tr><th>Connection</th><th>Last seen</th><th>Requests</th><th>Status</th><th /></tr></thead>
                <tbody>{sessions.map((s) => {
                  const expired = Date.parse(s.expires_at) < Date.now();
                  return (
                    <tr key={s.id}>
                      <td>{s.name}<div className="faint mono">{s.last_origin ?? '—'}</div></td>
                      <td className="dim">{s.last_seen_at ? new Date(s.last_seen_at).toLocaleString() : 'never'}</td>
                      <td className="mono">{s.request_count}</td>
                      <td>{s.revoked_at ? <span className="chip">revoked</span> : expired ? <span className="chip">expired</span> : <span className="chip ok">active</span>}</td>
                      <td>{!s.revoked_at && !expired && <button className="btn danger" onClick={async () => {
                        try { await api(`/api/sessions?id=${s.id}`, { method: 'DELETE' }); toast('Connection revoked', 'ok'); load(); } catch (e) { toast((e as Error).message, 'error'); }
                      }}>Revoke</button>}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            )}
          </>
        )}
    </div>
  );
}

function LocalCard() {
  const source = useStore((s) => s.source);
  const [url, setUrl] = useState('http://127.0.0.1:8787');
  const [token, setToken] = useState('');
  const [test, setTest] = useState<{ ok: boolean; msg: string } | null>(null);
  useEffect(() => { const c = bridgeConfig(); setUrl(c.url); setToken(c.token); }, []);
  const clean = url.replace(/\/$/, '');
  return (
    <div className="card">
      <ModeHead kind="local" title="Local bridge" desc="A small Node server on 127.0.0.1 receives captures and streams them here. Nothing is written to disk and nothing leaves your machine." />
      <ol className="steps">
        <li>In the repo, run <code>npm run bridge</code>. It prints a URL and a pairing token.</li>
        <li>Paste them below and save. The bookmarklet that appears talks only to the bridge.</li>
      </ol>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <input className="input mono" style={{ width: 220 }} value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Bridge URL" />
        <input className="input mono" style={{ width: 260 }} value={token} onChange={(e) => setToken(e.target.value)} placeholder="Pairing token" aria-label="Bridge token" autoComplete="off" />
        <button className="btn" onClick={async () => {
          try {
            const h = await fetch(`${clean}/health`).then((r) => r.json());
            const auth = await fetch(`${clean}/requests`, { headers: { 'x-supa-inspector-token': token.trim() } });
            setTest(auth.ok ? { ok: true, msg: `Bridge reachable, token accepted (${h.buffered} buffered, max ${h.max}).` } : { ok: false, msg: 'Bridge reachable, but the token was rejected.' });
          } catch { setTest({ ok: false, msg: `Nothing is listening at ${clean}. Run npm run bridge.` }); }
        }}>Test</button>
        <button className="btn primary" onClick={() => { saveBridgeConfig(url, token); if (source === 'local') switchSource('local'); toast('Bridge settings saved', 'ok'); }}>Save</button>
      </div>
      {test && <Banner kind={test.ok ? 'ok' : 'error'}>{test.msg}</Banner>}
      {token && (
        <div className="stack" style={{ marginTop: 10 }}>
          <span>Local bookmarklet (drag to bookmarks bar):</span>
          <div><BookmarkletLink agentUrl={`${clean}/agent.js?token=${encodeURIComponent(token.trim())}`} label="Supa Inspector (local)" /></div>
        </div>
      )}
    </div>
  );
}
