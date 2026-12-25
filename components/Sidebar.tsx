'use client';
import { useMemo } from 'react';
import { matchesCategory, setState, useStore, type Section } from '@/lib/client/store';
import type { ApiType, Category } from '@/lib/types';
import { Lane } from './ui';

const REQUESTS: { c: Category; label: string; api?: ApiType }[] = [
  { c: 'all', label: 'All' }, { c: 'fetch', label: 'Fetch' }, { c: 'xhr', label: 'XHR' },
  { c: 'rest', label: 'Supabase REST', api: 'rest' }, { c: 'rpc', label: 'Supabase RPC', api: 'rpc' },
  { c: 'auth', label: 'Auth', api: 'auth' }, { c: 'storage', label: 'Storage', api: 'storage' },
  { c: 'realtime', label: 'Realtime', api: 'realtime' }, { c: 'functions', label: 'Edge Functions', api: 'functions' },
  { c: 'pinned', label: 'Pinned' },
];
const DATABASE: { s: Section; label: string }[] = [
  { s: 'tables', label: 'Tables' }, { s: 'views', label: 'Views' }, { s: 'functions', label: 'Functions' },
  { s: 'relationships', label: 'Relationships' }, { s: 'rls', label: 'RLS policies' },
];
const OTHER: { s: Section; label: string }[] = [
  { s: 'settings', label: 'Settings' }, { s: 'connection', label: 'Connection' }, { s: 'security', label: 'Security' },
];

export function Sidebar() {
  const entries = useStore((s) => s.entries);
  const section = useStore((s) => s.section);
  const category = useStore((s) => s.category);
  const counts = useMemo(() => {
    const c = {} as Record<Category, number>;
    for (const r of REQUESTS) c[r.c] = 0;
    for (const e of entries) for (const r of REQUESTS) if (matchesCategory(e, r.c)) c[r.c]++;
    return c;
  }, [entries]);

  return (
    <nav className="sidebar" aria-label="Sections">
      <div className="side-group">
        <div className="side-title">Requests</div>
        {REQUESTS.map((r) => (
          <button key={r.c} className="side-item" aria-current={section === 'requests' && category === r.c}
            onClick={() => setState({ section: 'requests', category: r.c })}>
            {r.api ? <Lane api={r.api} /> : <span className="lane" />}
            {r.label}<span className="count">{counts[r.c] || ''}</span>
          </button>
        ))}
      </div>
      <div className="side-group">
        <div className="side-title">Database</div>
        {DATABASE.map((d) => <button key={d.s} className="side-item" aria-current={section === d.s} onClick={() => setState({ section: d.s })}><span className="lane" />{d.label}</button>)}
      </div>
      <div className="side-group">
        <div className="side-title">Other</div>
        {OTHER.map((d) => <button key={d.s} className="side-item" aria-current={section === d.s} onClick={() => setState({ section: d.s })}><span className="lane" />{d.label}</button>)}
      </div>
    </nav>
  );
}
