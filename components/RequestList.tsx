'use client';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { fmtMs, fmtTime, hostOf, pathOf } from '@/lib/client/format';
import { filterEntries, setState, useStore } from '@/lib/client/store';
import type { Entry } from '@/lib/types';
import { Empty, Lane, Method, Status } from './ui';

const ROW = 24;
const OVERSCAN = 12;
type SortKey = 'time' | 'method' | 'status' | 'url' | 'duration';

const Row = memo(function Row({ e, top, selected }: { e: Entry; top: number; selected: boolean }) {
  const path = pathOf(e.url);
  return (
    <div
      className={`rl-row${e.error || e.status >= 400 || e.status === 0 ? ' error-row' : ''}`}
      style={{ top }}
      role="row"
      aria-selected={selected}
      onMouseDown={() => setState({ selectedId: e.id })}
      title={e.url}
    >
      <Lane api={e.supabase?.apiType} />
      <span><Method m={e.method} /></span>
      <span><Status status={e.status} error={e.error} /></span>
      <span className="dim ellipsis">{e.supabase?.resource ?? e.transport}</span>
      <span className="path">
        {e.pinned && <span className="pin" aria-label="Pinned">●</span>}
        {e.flags.includes('replay') || e.flags.includes('explorer') ? <span className="faint">↻ </span> : null}
        {e.flags.includes('service_role_key') && <span className="st err" title="A service_role key was sent from the browser">⚠ </span>}
        <span className="host">{hostOf(e.url)}</span>{path}
        {e.transport === 'websocket' && e.statusText ? <span className="faint"> {e.statusText}</span> : null}
      </span>
      <span className="num">{fmtMs(e.durationMs)}</span>
      <span className="num">{fmtTime(e.ts)}</span>
    </div>
  );
});

export function RequestList() {
  const entries = useStore((s) => s.entries);
  const category = useStore((s) => s.category);
  const query = useStore((s) => s.query);
  const methodFilter = useStore((s) => s.methodFilter);
  const statusFilter = useStore((s) => s.statusFilter);
  const selectedId = useStore((s) => s.selectedId);
  const connection = useStore((s) => s.connection);
  const [sort, setSort] = useState<{ key: SortKey; asc: boolean }>({ key: 'time', asc: false });

  const [q, setQ] = useState(query);
  useEffect(() => { const t = setTimeout(() => setQ(query), 120); return () => clearTimeout(t); }, [query]);

  const rows = useMemo(() => {
    const list = filterEntries(entries, { category, query: q, methodFilter, statusFilter });
    if (sort.key === 'time' && !sort.asc) return list;
    const dir = sort.asc ? 1 : -1;
    const val = (e: Entry) => sort.key === 'time' ? e.ts : sort.key === 'method' ? e.method : sort.key === 'status' ? e.status : sort.key === 'url' ? pathOf(e.url) : e.durationMs;
    return [...list].sort((a, b) => (val(a) > val(b) ? dir : val(a) < val(b) ? -dir : 0));
  }, [entries, category, q, methodFilter, statusFilter, sort]);

  const vp = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ top: 0, height: 600 });
  useEffect(() => {
    const el = vp.current; if (!el) return;
    const ro = new ResizeObserver(() => setScroll((s) => ({ ...s, height: el.clientHeight })));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const onKey = (ev: React.KeyboardEvent) => {
    if (!['ArrowDown', 'ArrowUp', 'j', 'k', 'Home', 'End'].includes(ev.key)) return;
    ev.preventDefault();
    const i = rows.findIndex((r) => r.id === selectedId);
    let n = ev.key === 'ArrowDown' || ev.key === 'j' ? i + 1 : ev.key === 'ArrowUp' || ev.key === 'k' ? i - 1 : ev.key === 'Home' ? 0 : rows.length - 1;
    n = Math.max(0, Math.min(rows.length - 1, n));
    if (rows[n]) {
      setState({ selectedId: rows[n].id });
      const el = vp.current!;
      if (n * ROW < el.scrollTop) el.scrollTop = n * ROW;
      else if ((n + 1) * ROW > el.scrollTop + el.clientHeight) el.scrollTop = (n + 1) * ROW - el.clientHeight;
    }
  };

  const start = Math.max(0, Math.floor(scroll.top / ROW) - OVERSCAN);
  const end = Math.min(rows.length, Math.ceil((scroll.top + scroll.height) / ROW) + OVERSCAN);
  const header = (key: SortKey, label: string, right?: boolean) => (
    <span style={right ? { textAlign: 'right' } : undefined}>
      <button onClick={() => setSort((s) => ({ key, asc: s.key === key ? !s.asc : key !== 'time' }))} aria-label={`Sort by ${label}`}>
        {label}{sort.key === key ? (sort.asc ? ' ↑' : ' ↓') : ''}
      </button>
    </span>
  );

  return (
    <>
      <div className="rl-head" role="row">
        <span />{header('method', 'Method')}{header('status', 'Status')}<span>Resource</span>{header('url', 'URL')}{header('duration', 'Time', true)}{header('time', 'Started', true)}
      </div>
      <div className="rl-viewport" ref={vp} tabIndex={0} role="grid" aria-label="Captured requests" aria-rowcount={rows.length}
        onKeyDown={onKey} onScroll={(e) => setScroll({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}>
        {rows.length === 0 ? (
          entries.length ? <Empty title="No requests match">Clear the search or pick another category. Search supports <code className="mono">status:4xx</code>, <code className="mono">method:post</code>, <code className="mono">api:rpc</code>.</Empty>
            : <Empty title={connection.state === 'connected' ? 'Waiting for Supabase traffic' : 'Not capturing yet'}>
                <p>{connection.state === 'connected' ? 'Use your app in the target tab. Supabase requests appear here as they happen.' : connection.message || 'Open Connection to link a target tab.'}</p>
                {connection.state !== 'connected' && <button className="btn" onClick={() => setState({ section: 'connection' })}>Open Connection</button>}
              </Empty>
        ) : (
          <div style={{ height: rows.length * ROW, position: 'relative' }}>
            {rows.slice(start, end).map((e, i) => <Row key={e.id} e={e} top={(start + i) * ROW} selected={e.id === selectedId} />)}
          </div>
        )}
      </div>
    </>
  );
}

export function useFilteredCount() {
  const entries = useStore((s) => s.entries);
  const category = useStore((s) => s.category);
  const query = useStore((s) => s.query);
  const methodFilter = useStore((s) => s.methodFilter);
  const statusFilter = useStore((s) => s.statusFilter);
  return useMemo(() => filterEntries(entries, { category, query, methodFilter, statusFilter }).length, [entries, category, query, methodFilter, statusFilter]);
}
