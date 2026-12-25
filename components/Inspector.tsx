'use client';
import { useEffect, useMemo, useState } from 'react';
import { copyText, draftFromEntry, fmtBytes, fmtMs, prettyMaybe, toCurl, toFetch } from '@/lib/client/format';
import { activeSource } from '@/lib/client/sources';
import { replaceEntry, setState, toast, useStore, type InspectorTab } from '@/lib/client/store';
import type { Entry } from '@/lib/types';
import { JsonView } from './JsonView';
import { RequestEditor } from './RequestEditor';
import { API_LABEL, ApiChip, Banner, Empty, Icon, Method, Status, Val } from './ui';

const TABS: { id: InspectorTab; label: string }[] = [
  { id: 'headers', label: 'Headers' }, { id: 'params', label: 'Params' }, { id: 'request', label: 'Request' },
  { id: 'response', label: 'Response' }, { id: 'timing', label: 'Timing' }, { id: 'raw', label: 'Raw' }, { id: 'edit', label: 'Edit & Replay' },
];

const OPS: Record<string, string> = {
  eq: '=', neq: '≠', gt: '>', gte: '≥', lt: '<', lte: '≤', like: 'LIKE', ilike: 'ILIKE', is: 'IS', in: 'IN', cs: 'contains', cd: 'contained by',
  fts: 'full-text', plfts: 'full-text (plain)', phfts: 'full-text (phrase)', wfts: 'full-text (web)', not: 'NOT', ov: 'overlaps', match: '~', imatch: '~*',
};
function explainParam(key: string, value: string, isRest: boolean): string {
  if (!isRest) return '';
  if (key === 'select') return 'Columns / embedded relations to return';
  if (key === 'order') return 'Sort order';
  if (key === 'limit') return 'Row limit';
  if (key === 'offset') return 'Rows to skip';
  if (key === 'on_conflict') return 'Upsert conflict target';
  if (key === 'or' || key === 'and') return `Boolean ${key.toUpperCase()} group`;
  const m = value.match(/^(not\.)?([a-z]+)\.(.*)$/);
  if (m && OPS[m[2]]) return `Filter: ${key} ${m[1] ? 'NOT ' : ''}${OPS[m[2]]} ${m[3]}`;
  return '';
}

function Kv({ data }: { data: Record<string, string> }) {
  const keys = Object.keys(data);
  if (!keys.length) return <div className="body-pad faint" style={{ paddingLeft: 28 }}>None captured.</div>;
  return <dl className="kv">{keys.sort().map((k) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd><Val v={data[k]} /></dd></div>)}</dl>;
}

function rawText(e: Entry) {
  const lines = [`${e.method} ${e.url}`];
  for (const [k, v] of Object.entries(e.requestHeaders)) lines.push(`${k}: ${v}`);
  if (e.requestBody) lines.push('', prettyMaybe(e.requestBody));
  lines.push('', '', `HTTP ${e.status} ${e.statusText ?? ''}`.trim());
  for (const [k, v] of Object.entries(e.responseHeaders)) lines.push(`${k}: ${v}`);
  if (e.responseBody) lines.push('', e.responseBody);
  return lines.join('\n');
}

export function Inspector() {
  const selectedId = useStore((s) => s.selectedId);
  const entries = useStore((s) => s.entries);
  const tab = useStore((s) => s.inspectorTab);
  const entry = useMemo(() => entries.find((e) => e.id === selectedId) ?? null, [entries, selectedId]);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    setLoadError(null);
    if (entry && !entry.hasDetail) activeSource()?.loadDetail(entry.id).catch((e) => setLoadError(e.message));
  }, [entry?.id, entry?.hasDetail]); // eslint-disable-line react-hooks/exhaustive-deps

  const draft = useMemo(() => (entry ? draftFromEntry(entry) : null), [entry?.id, entry?.hasDetail]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!entry) return <Empty title="No request selected">Select a request to inspect headers, bodies and timing. <span className="faint">↑/↓ to move, Esc to close.</span></Empty>;

  const params = (() => { try { return [...new URL(entry.url).searchParams]; } catch { return []; } })();
  const isRest = entry.supabase?.apiType === 'rest' || entry.supabase?.apiType === 'rpc';

  async function togglePin() {
    const pinned = !entry!.pinned;
    try { await activeSource()?.setPinned(entry!.id, pinned); replaceEntry({ ...entry!, pinned }); }
    catch (e) { toast((e as Error).message, 'error'); }
  }
  async function remove() {
    try { await activeSource()?.remove(entry!.id); setState((s) => ({ entries: s.entries.filter((x) => x.id !== entry!.id), selectedId: null })); }
    catch (e) { toast((e as Error).message, 'error'); }
  }
  const copy = async (t: string, what: string) => toast((await copyText(t)) ? `${what} copied` : 'Clipboard unavailable', 'ok');

  return (
    <>
      <div className="insp-summary">
        <div className="row">
          <Method m={entry.method} /><Status status={entry.status} error={entry.error} />
          <span className="dim">{entry.statusText}</span>
          <span className="grow" />
          <button className={`btn ghost icon${entry.pinned ? ' on' : ''}`} onClick={togglePin} title={entry.pinned ? 'Unpin' : 'Pin (kept past retention)'} aria-pressed={entry.pinned}><Icon.pin /></button>
          <button className="btn ghost icon" onClick={() => copy(toCurl(draftFromEntry(entry)), 'cURL')} title="Copy as cURL"><Icon.copy /></button>
          <button className="btn ghost" onClick={() => copy(toFetch(draftFromEntry(entry)), 'fetch()')} title="Copy as fetch">fetch</button>
          <button className="btn ghost" onClick={() => setState({ inspectorTab: 'edit' })} title="Duplicate into the editor">Duplicate</button>
          <button className="btn ghost icon" onClick={remove} title="Delete from history"><Icon.trash /></button>
          <button className="btn ghost icon" onClick={() => setState({ selectedId: null })} title="Close (Esc)"><Icon.close /></button>
        </div>
        <div className="insp-url"><Val v={entry.url} /></div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 4 }}>
          <ApiChip api={entry.supabase?.apiType} />
          <span className="chip">{entry.transport}</span>
          {entry.supabase?.projectRef && <span className="chip ok">{entry.supabase.projectRef}</span>}
          {entry.flags.includes('service_role_key') && <span className="chip bad">service_role key sent from browser</span>}
          {entry.flags.includes('secret_key') && <span className="chip bad">secret key sent from browser</span>}
          {entry.flags.includes('redacted') && <span className="chip warn">secrets redacted</span>}
          {entry.flags.includes('replay') && <span className="chip">replay</span>}
          {entry.flags.includes('explorer') && <span className="chip">explorer</span>}
        </div>
      </div>
      {entry.flags.includes('service_role_key') && (
        <Banner kind="error"><span><strong>A service_role key was used in the browser.</strong> Anyone who opens this app can read it from the network tab and bypass every RLS policy. Rotate the key in Supabase → Project Settings → API and move privileged calls to a server or Edge Function.</span></Banner>
      )}
      {entry.error && <Banner kind="error">{entry.error}</Banner>}
      {loadError && <Banner kind="error">Could not load details: {loadError}</Banner>}

      <div className="tabs" role="tablist">
        {TABS.map((t) => <button key={t.id} className="tab" role="tab" aria-selected={tab === t.id} onClick={() => setState({ inspectorTab: t.id })}>{t.label}</button>)}
      </div>
      <div className="pane-body" role="tabpanel">
        {!entry.hasDetail && tab !== 'timing' && !loadError ? <div className="body-pad dim">Loading…</div> : (
          <>
            {tab === 'headers' && (
              <>
                <details className="section" open><summary>General</summary>
                  <dl className="kv">
                    <dt>Request URL</dt><dd><Val v={entry.url} /></dd>
                    <dt>Method</dt><dd>{entry.method}</dd>
                    <dt>Status</dt><dd><Status status={entry.status} error={entry.error} /> {entry.statusText}</dd>
                    <dt>Duration</dt><dd>{fmtMs(entry.durationMs)}</dd>
                    <dt>Started</dt><dd>{new Date(entry.ts).toISOString()}</dd>
                    <dt>Page</dt><dd>{entry.pageOrigin ?? '—'}</dd>
                    <dt>Sizes</dt><dd>request {fmtBytes(entry.requestSize)} · response {fmtBytes(entry.responseSize)}</dd>
                  </dl>
                </details>
                {entry.supabase && (
                  <details className="section" open><summary>Supabase</summary>
                    <dl className="kv">
                      <dt>Project</dt><dd>{entry.supabase.projectRef ?? 'self-hosted / custom domain'}</dd>
                      <dt>Project URL</dt><dd>{entry.supabase.projectUrl}</dd>
                      <dt>API type</dt><dd>{API_LABEL[entry.supabase.apiType]}</dd>
                      <dt>Endpoint</dt><dd>{entry.supabase.endpoint}</dd>
                      {entry.supabase.resource && <><dt>{entry.supabase.apiType === 'rest' ? 'Table / view' : entry.supabase.apiType === 'rpc' ? 'Function' : entry.supabase.apiType === 'storage' ? 'Bucket' : 'Resource'}</dt><dd>{entry.supabase.resource}</dd></>}
                      <dt>Role</dt><dd>{roleOf(entry)}</dd>
                    </dl>
                  </details>
                )}
                <details className="section" open><summary>Response headers</summary><Kv data={entry.responseHeaders} /></details>
                <details className="section" open><summary>Request headers</summary><Kv data={entry.requestHeaders} /></details>
              </>
            )}
            {tab === 'params' && (params.length ? (
              <table className="cols-table">
                <thead><tr><th>Name</th><th>Value</th>{isRest && <th>Meaning</th>}</tr></thead>
                <tbody>{params.map(([k, v], i) => <tr key={i}><td>{k}</td><td><Val v={v} /></td>{isRest && <td className="dim">{explainParam(k, v, isRest)}</td>}</tr>)}</tbody>
              </table>
            ) : <div className="body-pad dim">No query parameters.</div>)}
            {tab === 'request' && <>{truncNote(entry.requestBodyTruncated, entry.requestSize)}<JsonView text={entry.requestBody} note={entry.bodyNote} /></>}
            {tab === 'response' && <>{truncNote(entry.responseBodyTruncated, entry.responseSize)}<JsonView text={entry.responseBody} note={entry.bodyNote} /></>}
            {tab === 'timing' && <Timing e={entry} />}
            {tab === 'raw' && <pre className="raw">{rawText(entry)}</pre>}
            {tab === 'edit' && draft && <RequestEditor initial={draft} />}
          </>
        )}
      </div>
    </>
  );
}

function roleOf(e: Entry) {
  const a = e.requestHeaders.authorization ?? e.requestHeaders.apikey ?? '';
  const m = a.match(/role=([a-z_]+)/);
  return m ? m[1] : a ? 'unknown (non-JWT key)' : 'none';
}

function truncNote(t: boolean, size: number) {
  return t ? <Banner kind="warn">Body truncated for storage ({fmtBytes(size)} total). Raise “Max body size” in Settings to keep more.</Banner> : null;
}

function Timing({ e }: { e: Entry }) {
  const total = Math.max(e.durationMs, 1);
  const ttfb = e.timing?.ttfb ?? null;
  const rows: [string, number, number, string][] = ttfb != null
    ? [['Waiting (TTFB)', 0, ttfb, 'var(--api-rest)'], ['Content download', ttfb, total - ttfb, 'var(--supa)']]
    : [['Total', 0, total, 'var(--api-rest)']];
  return (
    <>
      <div className="waterfall">
        {rows.map(([label, start, dur, color]) => (
          <div key={label} style={{ display: 'contents' }}>
            <span className="dim">{label}</span>
            <div className="bar-track"><div className="bar" style={{ left: `${(start / total) * 100}%`, width: `${Math.max(0.5, (dur / total) * 100)}%`, background: color }} /></div>
            <span style={{ textAlign: 'right' }}>{fmtMs(dur)}</span>
          </div>
        ))}
        <span className="dim">Total</span><span /><span style={{ textAlign: 'right' }}>{fmtMs(e.durationMs)}</span>
      </div>
      <p className="body-pad faint">Measured in the page with performance.now(). DNS, TLS and queueing are included in “Waiting” because page scripts cannot observe them separately.</p>
    </>
  );
}
