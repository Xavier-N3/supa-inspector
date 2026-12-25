'use client';
import { useEffect, useMemo, useState } from 'react';
import { core } from '@/lib/client/core';
import { copyText, fmtMs, prettyMaybe, toCurl, toFetch } from '@/lib/client/format';
import { credsHeadersFor, loadCreds } from '@/lib/client/postgrest';
import { extensionSource } from '@/lib/client/sources';
import { addEntries, getState, setState, toast, useStore } from '@/lib/client/store';
import { api } from '@/lib/client/supabase';
import type { CapturedEntry, Entry, RequestDraft, Template } from '@/lib/types';
import { JsonView } from './JsonView';
import { Banner, Icon, Status } from './ui';

const METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'HEAD', 'OPTIONS'];
// Headers the browser controls or that must never be forged from the dashboard.
const BLOCKED = /^(host|cookie|content-length|connection|origin|referer|user-agent|accept-encoding|sec-|proxy-|x-forwarded-)/i;
const LOCAL_TEMPLATES = 'si.templates';

type ReplayMode = { kind: 'direct' } | { kind: 'extension'; tabId: number };

function paramsFromUrl(url: string) {
  try { return [...new URL(url).searchParams].map(([key, value]) => ({ key, value, enabled: true })); } catch { return []; }
}
function urlWithParams(url: string, params: { key: string; value: string; enabled: boolean }[]) {
  try {
    const u = new URL(url);
    const qs = params.filter((p) => p.enabled && p.key).map((p) => `${encodeURIComponent(p.key)}=${encodeURIComponent(p.value).replace(/%2C/g, ',').replace(/%28/g, '(').replace(/%29/g, ')').replace(/%2A/g, '*')}`).join('&');
    return `${u.origin}${u.pathname}${qs ? `?${qs}` : ''}`;
  } catch { return url; }
}

function loadLocalTemplates(): Template[] {
  try { return JSON.parse(localStorage.getItem(LOCAL_TEMPLATES) || '[]'); } catch { return []; }
}

export function RequestEditor({ initial }: { initial: RequestDraft }) {
  const [d, setD] = useState<RequestDraft>(initial);
  useEffect(() => setD(initial), [initial]);
  const [params, setParams] = useState(() => paramsFromUrl(initial.url));
  useEffect(() => setParams(paramsFromUrl(initial.url)), [initial.url]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ entry?: CapturedEntry; error?: string; used?: string[] } | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const userEmail = useStore((s) => s.userEmail);
  useStore((s) => s.targetsTick);
  const targets = (extensionSource?.targets ?? []).filter((t) => t.enabled);
  const [mode, setMode] = useState<ReplayMode>({ kind: 'direct' });

  useEffect(() => {
    if (userEmail) api<{ templates: Template[] }>('/api/templates').then((r) => setTemplates(r.templates), () => setTemplates(loadLocalTemplates()));
    else setTemplates(loadLocalTemplates());
  }, [userEmail]);

  const bodyAllowed = !['GET', 'HEAD'].includes(d.method);
  const bodyError = useMemo(() => {
    if (!bodyAllowed || !d.body.trim()) return null;
    const ct = d.headers.find((h) => h.key.toLowerCase() === 'content-type' && h.enabled)?.value ?? 'application/json';
    if (!ct.includes('json')) return null;
    try { JSON.parse(d.body); return null; } catch (e) { return (e as Error).message; }
  }, [d.body, d.headers, bodyAllowed]);

  const urlError = useMemo(() => { try { const u = new URL(d.url); return /^https?:$/.test(u.protocol) ? null : 'Only http(s) URLs can be replayed.'; } catch { return 'Enter an absolute URL.'; } }, [d.url]);

  const credPlan = useMemo(() => {
    const redacted = d.headers.filter((h) => h.enabled && h.value.includes('[REDACTED')).map((h) => h.key.toLowerCase());
    if (!redacted.length) return null;
    if (mode.kind === 'extension') return `Redacted ${redacted.join(', ')} will be filled in by the target tab from credentials it already sent to this origin. They never reach the dashboard.`;
    const creds = credsHeadersFor(loadCreds(), d.url);
    const filled = redacted.filter((k) => k in Object.fromEntries(Object.entries(creds).map(([k, v]) => [k.toLowerCase(), v])));
    const omitted = redacted.filter((k) => !filled.includes(k));
    return [
      filled.length ? `${filled.join(', ')} will use the credentials you entered in Database → Connect.` : '',
      omitted.length ? `${omitted.join(', ')} will be omitted — connect the database explorer for this project, or replay through the extension.` : '',
    ].filter(Boolean).join(' ');
  }, [d.headers, d.url, mode]);

  const setHeader = (i: number, patch: Partial<RequestDraft['headers'][number]>) =>
    setD((x) => ({ ...x, headers: x.headers.map((h, j) => (j === i ? { ...h, ...patch } : h)) }));
  const setParam = (i: number, patch: Partial<{ key: string; value: string; enabled: boolean }>) => {
    const next = params.map((p, j) => (j === i ? { ...p, ...patch } : p));
    setParams(next); setD((x) => ({ ...x, url: urlWithParams(x.url, next) }));
  };

  async function replay() {
    if (urlError || bodyError) return;
    setBusy(true); setResult(null);
    const headers: Record<string, string> = {};
    for (const h of d.headers) if (h.enabled && h.key && !BLOCKED.test(h.key)) headers[h.key.toLowerCase()] = h.value;
    const body = bodyAllowed && d.body ? d.body : undefined;
    try {
      if (mode.kind === 'extension') {
        const r = await extensionSource.replay(mode.tabId, { method: d.method, url: d.url, headers, body });
        setResult({ entry: r.entry, error: r.error, used: r.credentialsUsed });
        if (r.entry) push(r.entry);
      } else {
        const creds = credsHeadersFor(loadCreds(), d.url);
        const credsLower = Object.fromEntries(Object.entries(creds).map(([k, v]) => [k.toLowerCase(), v]));
        const used: string[] = [];
        for (const [k, v] of Object.entries(headers)) {
          if (!v.includes('[REDACTED')) continue;
          if (credsLower[k]) { headers[k] = credsLower[k]; used.push(k); } else delete headers[k];
        }
        const t0 = performance.now(), ts = Date.now();
        let res: Response;
        try { res = await fetch(d.url, { method: d.method, headers, body, credentials: 'omit' }); }
        catch { throw new Error('The browser blocked the request or the host is unreachable. Cross-origin replays need the target to allow this dashboard\u2019s origin (CORS). Supabase APIs do; your own API may not — replay through the extension instead.'); }
        const ttfb = performance.now() - t0;
        const text = await res.text();
        const resHeaders: Record<string, string> = {}; res.headers.forEach((v, k) => { resHeaders[k] = v; });
        const entry = core.sanitizeEntry({
          id: crypto.randomUUID(), ts, transport: 'replay', method: d.method, url: d.url, status: res.status, statusText: res.statusText,
          durationMs: performance.now() - t0, requestHeaders: headers, responseHeaders: resHeaders, requestBody: body ?? null, responseBody: text,
          flags: ['replay'], pageOrigin: location.origin, timing: { start: 0, ttfb, end: performance.now() - t0 },
        }, { maxBody: getState().settings.max_body_bytes });
        setResult({ entry, used });
        push(entry);
      }
    } catch (e) {
      setResult({ error: (e as Error).message });
    } finally { setBusy(false); }
  }

  function push(e: CapturedEntry) {
    addEntries([{ ...e, id: e.id || crypto.randomUUID(), pinned: false, hasDetail: true, source: 'replay' } as Entry]);
  }

  async function saveTemplate() {
    const name = prompt('Template name', `${d.method} ${(() => { try { return new URL(d.url).pathname; } catch { return d.url; } })()}`);
    if (!name) return;
    const payload = { name, method: d.method, url: d.url, headers: d.headers, body: d.body };
    try {
      if (userEmail) {
        const { template } = await api<{ template: Template }>('/api/templates', { method: 'POST', body: JSON.stringify(payload) });
        setTemplates((t) => [template, ...t]);
      } else {
        const t: Template = {
          id: crypto.randomUUID(), name, method: d.method, url: core.redactUrl(d.url),
          headers: d.headers.map((h) => ({ ...h, value: core.redactHeaders({ [h.key]: h.value })[h.key.toLowerCase()] ?? '' })),
          body: core.redactBody(d.body, 'application/json') ?? '',
        };
        const next = [t, ...loadLocalTemplates()].slice(0, 100);
        localStorage.setItem(LOCAL_TEMPLATES, JSON.stringify(next));
        setTemplates(next);
      }
      toast('Template saved', 'ok');
    } catch (e) { toast((e as Error).message, 'error'); }
  }

  const copy = async (text: string, what: string) => toast(await copyText(text) ? `${what} copied — credentials are placeholders` : 'Clipboard unavailable', 'ok');

  return (
    <div className="editor">
      <div className="req-line">
        <select className="select" value={d.method} onChange={(e) => setD({ ...d, method: e.target.value })} aria-label="HTTP method">
          {METHODS.map((m) => <option key={m}>{m}</option>)}
        </select>
        <input className={`input${urlError ? ' invalid' : ''}`} value={d.url} spellCheck={false} aria-label="Request URL"
          onChange={(e) => { setD({ ...d, url: e.target.value }); setParams(paramsFromUrl(e.target.value)); }} />
      </div>
      {urlError && <span className="st err">{urlError}</span>}

      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button className="btn primary" onClick={replay} disabled={busy || !!urlError || !!bodyError}>{busy ? 'Sending…' : 'Replay'}</button>
        <select className="select" aria-label="Replay through" value={mode.kind === 'direct' ? 'direct' : String(mode.tabId)}
          onChange={(e) => setMode(e.target.value === 'direct' ? { kind: 'direct' } : { kind: 'extension', tabId: Number(e.target.value) })}>
          <option value="direct">From dashboard (your credentials)</option>
          {targets.map((t) => <option key={t.tabId} value={t.tabId}>In target tab: {t.title.slice(0, 40)}</option>)}
        </select>
        <span className="grow" />
        <button className="btn" onClick={() => copy(toCurl(d), 'cURL')}><Icon.copy />Copy cURL</button>
        <button className="btn" onClick={() => copy(toFetch(d), 'fetch()')}><Icon.copy />Copy Fetch</button>
        <button className="btn" onClick={saveTemplate}>Save as Template</button>
        {templates.length > 0 && (
          <select className="select" aria-label="Load template" value="" onChange={(e) => {
            const t = templates.find((x) => x.id === e.target.value);
            if (t) { setD({ method: t.method, url: t.url, headers: t.headers, body: prettyMaybe(t.body) }); setParams(paramsFromUrl(t.url)); }
          }}>
            <option value="">Templates…</option>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
      </div>
      {credPlan && <div className="cred-note">{credPlan}</div>}
      {['POST', 'PATCH', 'PUT', 'DELETE'].includes(d.method) && (
        <Banner kind="warn"><span><strong>{d.method === 'DELETE' ? 'DELETE' : 'WRITE'}</strong> — replaying this request changes data in the target project, subject to its RLS policies.</span></Banner>
      )}

      <h4>Query parameters</h4>
      <div className="kv-edit">
        {params.map((p, i) => (
          <Kv key={i} k={p.key} v={p.value} on={p.enabled} onChange={(patch) => setParam(i, patch)}
            onRemove={() => { const next = params.filter((_, j) => j !== i); setParams(next); setD((x) => ({ ...x, url: urlWithParams(x.url, next) })); }} />
        ))}
      </div>
      <div><button className="btn ghost" onClick={() => setParams([...params, { key: '', value: '', enabled: true }])}><Icon.plus />Add parameter</button></div>

      <h4>Headers</h4>
      <div className="kv-edit">
        {d.headers.map((h, i) => (
          <Kv key={i} k={h.key} v={h.value} on={h.enabled} blocked={BLOCKED.test(h.key)} onChange={(patch) => setHeader(i, patch)}
            onRemove={() => setD((x) => ({ ...x, headers: x.headers.filter((_, j) => j !== i) }))} />
        ))}
      </div>
      <div><button className="btn ghost" onClick={() => setD({ ...d, headers: [...d.headers, { key: '', value: '', enabled: true }] })}><Icon.plus />Add header</button></div>

      {bodyAllowed && (
        <>
          <h4>Body</h4>
          <textarea className={`textarea${bodyError ? ' invalid' : ''}`} rows={Math.min(18, Math.max(5, d.body.split('\n').length + 1))} value={d.body} spellCheck={false}
            onChange={(e) => setD({ ...d, body: e.target.value })} aria-label="Request body" />
          <div className="row">
            {bodyError ? <span className="st err">Invalid JSON: {bodyError}</span> : <span className="faint">JSON is validated before sending.</span>}
            <span className="grow" />
            <button className="btn ghost" onClick={() => setD({ ...d, body: prettyMaybe(d.body) })}>Format</button>
          </div>
        </>
      )}

      {result && (
        <div className="card" style={{ padding: 0 }}>
          {result.error ? <Banner kind="error">{result.error}</Banner> : result.entry && (
            <>
              <div className="pane-head">
                <Status status={result.entry.status} error={result.entry.error} />
                <span className="dim">{result.entry.statusText}</span>
                <span className="dim">{fmtMs(result.entry.durationMs)}</span>
                {!!result.used?.length && <span className="chip">used: {result.used.join(', ')}</span>}
                <span className="grow" />
                <button className="btn ghost" onClick={() => setState({ selectedId: result.entry!.id, inspectorTab: 'response' })}>Open in inspector</button>
              </div>
              {result.entry.status === 401 && <Banner kind="warn">401: the request was not authenticated. Redacted credentials may have been omitted — see the note above.</Banner>}
              {result.entry.status === 403 && <Banner kind="warn">403: authenticated, but the role lacks permission. This is usually an RLS policy or GRANT doing its job.</Banner>}
              <div style={{ maxHeight: 360, overflow: 'auto' }}><JsonView text={result.entry.responseBody} note={result.entry.bodyNote} /></div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Kv({ k, v, on, blocked, onChange, onRemove }: { k: string; v: string; on: boolean; blocked?: boolean; onChange: (p: { key?: string; value?: string; enabled?: boolean }) => void; onRemove: () => void }) {
  const redacted = v.includes('[REDACTED');
  return (
    <>
      <input type="checkbox" checked={on && !blocked} disabled={blocked} onChange={(e) => onChange({ enabled: e.target.checked })} aria-label={`Enable ${k}`} />
      <input className="input" value={k} placeholder="name" spellCheck={false} onChange={(e) => onChange({ key: e.target.value })} title={blocked ? 'The browser controls this header; it will not be sent' : undefined} style={blocked ? { textDecoration: 'line-through', color: 'var(--faint)' } : undefined} />
      <input className="input" value={v} placeholder="value" spellCheck={false} onChange={(e) => onChange({ value: e.target.value })} style={redacted ? { color: 'var(--warn)' } : undefined}
        title={redacted ? 'Redacted at capture. Filled from your provided credentials at replay time, or omitted.' : undefined} />
      <button className="btn ghost icon" onClick={onRemove} aria-label={`Remove ${k}`}><Icon.close /></button>
    </>
  );
}
