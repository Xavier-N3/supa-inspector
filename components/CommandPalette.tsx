'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { pathOf } from '@/lib/client/format';
import { switchSource } from '@/lib/client/sources';
import { getState, setState, useStore, type Section } from '@/lib/client/store';
import type { Category } from '@/lib/types';
import { clearHistory, exportRequests } from './Toolbar';
import { Method, Status } from './ui';

interface Cmd { id: string; group: string; label: React.ReactNode; text: string; hint?: string; run: () => void }

const go = (section: Section, category?: Category) => () => setState({ section, ...(category ? { category } : {}) });

const COMMANDS: Omit<Cmd, 'id'>[] = [
  { group: 'Go to', text: 'All requests', label: 'All requests', run: go('requests', 'all') },
  { group: 'Go to', text: 'Supabase REST requests', label: 'Supabase REST requests', run: go('requests', 'rest') },
  { group: 'Go to', text: 'RPC requests', label: 'RPC requests', run: go('requests', 'rpc') },
  { group: 'Go to', text: 'Auth requests', label: 'Auth requests', run: go('requests', 'auth') },
  { group: 'Go to', text: 'Storage requests', label: 'Storage requests', run: go('requests', 'storage') },
  { group: 'Go to', text: 'Realtime', label: 'Realtime', run: go('requests', 'realtime') },
  { group: 'Go to', text: 'Pinned requests', label: 'Pinned requests', run: go('requests', 'pinned') },
  { group: 'Go to', text: 'Database tables', label: 'Database tables', run: go('tables') },
  { group: 'Go to', text: 'Database views', label: 'Database views', run: go('views') },
  { group: 'Go to', text: 'Database functions rpc', label: 'Database functions', run: go('functions') },
  { group: 'Go to', text: 'Schema relationships foreign keys', label: 'Schema relationships', run: go('relationships') },
  { group: 'Go to', text: 'RLS policies', label: 'RLS policies', run: go('rls') },
  { group: 'Go to', text: 'Connection bookmarklet extension bridge', label: 'Connection', run: go('connection') },
  { group: 'Go to', text: 'Settings retention', label: 'Settings', run: go('settings') },
  { group: 'Go to', text: 'Security redaction privacy', label: 'Security', run: go('security') },
  { group: 'Actions', text: 'Search requests filter', label: 'Search requests', hint: 'Ctrl P', run: () => setState((s) => ({ section: 'requests', searchFocusTick: s.searchFocusTick + 1 })) },
  { group: 'Actions', text: 'Refresh reload', label: 'Refresh', hint: 'Ctrl R', run: () => setState((s) => ({ refreshTick: s.refreshTick + 1 })) },
  { group: 'Actions', text: 'Pause resume recording', label: 'Pause / resume recording', run: () => setState((s) => ({ paused: !s.paused })) },
  { group: 'Actions', text: 'Clear history', label: 'Clear history (keep pinned)', run: clearHistory },
  { group: 'Actions', text: 'Export HAR', label: 'Export as HAR', run: () => exportRequests('har') },
  { group: 'Actions', text: 'Export JSON', label: 'Export as JSON', run: () => exportRequests('json') },
  { group: 'Actions', text: 'Show only errors 4xx 5xx', label: 'Show only errors', run: () => setState({ section: 'requests', statusFilter: 'error' }) },
  { group: 'Actions', text: 'Reset filters', label: 'Reset all filters', run: () => setState({ query: '', methodFilter: null, statusFilter: 'all', category: 'all' }) },
  { group: 'Source', text: 'Use extension source', label: 'Capture via extension', run: () => switchSource('extension') },
  { group: 'Source', text: 'Use local bridge source', label: 'Capture via local bridge', run: () => switchSource('local') },
  { group: 'Source', text: 'Use cloud source', label: 'Capture via cloud', run: () => switchSource('cloud') },
];

export function CommandPalette() {
  const open = useStore((s) => s.paletteOpen);
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) { setQ(''); setIdx(0); setTimeout(() => input.current?.focus(), 0); } }, [open]);

  const items = useMemo<Cmd[]>(() => {
    if (!open) return [];
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const match = (t: string) => terms.every((x) => t.toLowerCase().includes(x));
    const cmds = COMMANDS.filter((c) => match(c.text)).map((c, i) => ({ ...c, id: `c${i}` }));
    const reqs: Cmd[] = terms.length ? getState().entries.filter((e) => match(`${e.method} ${e.status} ${e.url}`)).slice(0, 12).map((e) => ({
      id: e.id, group: 'Requests', text: e.url,
      label: <span className="row mono" style={{ minWidth: 0 }}><Method m={e.method} /><Status status={e.status} error={e.error} /><span className="ellipsis">{pathOf(e.url)}</span></span>,
      run: () => setState({ section: 'requests', selectedId: e.id }),
    })) : [];
    return [...cmds, ...reqs];
  }, [q, open]);

  if (!open) return null;
  const close = () => setState({ paletteOpen: false });
  const run = (c?: Cmd) => { if (!c) return; close(); c.run(); };
  let lastGroup = '';

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal palette" role="dialog" aria-label="Command palette">
        <input ref={input} className="input" placeholder="Type a command or search requests…" value={q}
          onChange={(e) => { setQ(e.target.value); setIdx(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(items.length - 1, i + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); run(items[idx]); }
            else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
          }} aria-activedescendant={items[idx]?.id} role="combobox" aria-expanded aria-controls="palette-list" />
        <div className="palette-list" id="palette-list" role="listbox">
          {!items.length && <div className="body-pad dim">No matches.</div>}
          {items.map((c, i) => {
            const head = c.group !== lastGroup ? (lastGroup = c.group, <div className="palette-group">{c.group}</div>) : null;
            return (
              <div key={c.id}>
                {head}
                <div id={c.id} className="palette-item" role="option" aria-selected={i === idx} onMouseEnter={() => setIdx(i)} onClick={() => run(c)}>
                  {c.label}{c.hint && <span className="hint"><span className="kbd">{c.hint}</span></span>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
