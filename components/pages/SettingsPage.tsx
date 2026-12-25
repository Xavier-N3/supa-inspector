'use client';
import { useEffect, useState } from 'react';
import { extensionSource, signOut } from '@/lib/client/sources';
import { setState, toast, useStore } from '@/lib/client/store';
import { api, cloudConfigured } from '@/lib/client/supabase';
import type { InspectorSettings } from '@/lib/types';
import { Banner } from '../ui';

export function loadLocalSettings(): Partial<InspectorSettings> {
  try { return JSON.parse(localStorage.getItem('si.settings') || '{}'); } catch { return {}; }
}

export function applySettings(s: InspectorSettings) {
  setState((st) => ({ settings: s, entries: st.entries.length > s.max_requests ? st.entries.filter((e, i) => e.pinned || i < s.max_requests) : st.entries }));
  extensionSource?.configure(s.capture_scope, s.max_body_bytes);
}

export function SettingsPage() {
  const settings = useStore((s) => s.settings);
  const userEmail = useStore((s) => s.userEmail);
  const [form, setForm] = useState(settings);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setForm(settings), [settings]);

  async function save() {
    setError(null);
    const s: InspectorSettings = {
      max_requests: Math.round(form.max_requests), retention_days: Math.round(form.retention_days),
      capture_scope: form.capture_scope, max_body_bytes: Math.round(form.max_body_bytes),
    };
    if (s.max_requests < 50 || s.max_requests > 20000) return setError('Maximum requests must be between 50 and 20,000.');
    if (s.retention_days < 1 || s.retention_days > 90) return setError('Retention must be between 1 and 90 days.');
    if (s.max_body_bytes < 1024 || s.max_body_bytes > 1048576) return setError('Max body size must be between 1 KB and 1 MB.');
    localStorage.setItem('si.settings', JSON.stringify(s));
    if (userEmail) {
      try { await api('/api/settings', { method: 'PUT', body: JSON.stringify(s) }); }
      catch (e) { return setError(`Saved locally, but syncing to cloud failed: ${(e as Error).message}`); }
    }
    applySettings(s);
    toast('Settings saved', 'ok');
  }

  const num = (k: keyof InspectorSettings, v: string) => setForm({ ...form, [k]: Number(v) });
  return (
    <div className="pane-body"><div className="doc">
      <h1>Settings</h1>
      {error && <Banner kind="error">{error}</Banner>}
      <h2>Capture</h2>
      <div className="stack" style={{ maxWidth: 440 }}>
        <label className="field">Capture scope
          <select className="select" value={form.capture_scope} onChange={(e) => setForm({ ...form, capture_scope: e.target.value as InspectorSettings['capture_scope'] })}>
            <option value="supabase">Supabase traffic only (recommended)</option>
            <option value="all">All fetch / XHR / WebSocket traffic</option>
          </select>
        </label>
        <p style={{ margin: 0 }}>“All traffic” also captures your own APIs and third-party calls. Redaction still applies, but more data leaves the page. Takes effect for new bookmarklet loads and immediately for the extension.</p>
        <label className="field">Max body size per request (KB)
          <input className="input" type="number" min={1} max={1024} value={Math.round(form.max_body_bytes / 1024)} onChange={(e) => num('max_body_bytes', String(Number(e.target.value) * 1024))} />
        </label>
      </div>
      <h2>History</h2>
      <div className="stack" style={{ maxWidth: 440 }}>
        <label className="field">Maximum requests kept
          <input className="input" type="number" min={50} max={20000} value={form.max_requests} onChange={(e) => num('max_requests', e.target.value)} />
        </label>
        <label className="field">Cloud retention (days)
          <input className="input" type="number" min={1} max={90} value={form.retention_days} onChange={(e) => num('retention_days', e.target.value)} disabled={!userEmail} />
        </label>
        <p style={{ margin: 0 }}>Older requests are pruned automatically. Pinned requests are always kept.</p>
      </div>
      <div className="row" style={{ marginTop: 14 }}><button className="btn primary" onClick={save}>Save settings</button></div>

      <h2>Account</h2>
      {!cloudConfigured() ? <p>Cloud mode is not configured on this deployment. Extension and local bridge modes don&rsquo;t need an account.</p>
        : userEmail ? <div className="row"><span>Signed in as <strong>{userEmail}</strong></span><button className="btn" onClick={signOut}>Sign out</button></div>
        : <p><a href="/login">Sign in</a> to sync history, templates and settings across devices.</p>}

      <h2>Layout</h2>
      <div className="row">
        <button className="btn" onClick={() => { Object.keys(localStorage).filter((k) => k.startsWith('si.pane.')).forEach((k) => localStorage.removeItem(k)); location.reload(); }}>Reset panel sizes</button>
        <button className="btn danger" onClick={() => {
          if (!confirm('Remove all Supa Inspector data stored in this browser (settings, local templates, bridge token, database credentials)?')) return;
          Object.keys(localStorage).filter((k) => k.startsWith('si.')).forEach((k) => localStorage.removeItem(k));
          sessionStorage.clear(); setState({ entries: [], selectedId: null }); toast('Local data cleared', 'ok');
        }}>Clear local data</button>
      </div>
    </div></div>
  );
}
