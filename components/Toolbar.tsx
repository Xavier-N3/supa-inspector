'use client';
import { useEffect, useRef, useState } from 'react';
import { download, toHar } from '@/lib/client/format';
import { activeSource, switchSource } from '@/lib/client/sources';
import { filterEntries, getState, setState, toast, useStore, type StatusFilter } from '@/lib/client/store';
import { Icon } from './ui';

export async function clearHistory() {
  try { await activeSource()?.clear(false); toast('Cleared (pinned requests kept)', 'ok'); }
  catch (e) { toast((e as Error).message, 'error'); }
}
export function exportRequests(kind: 'json' | 'har') {
  const s = getState();
  const list = filterEntries(s.entries, s);
  if (!list.length) { toast('Nothing to export'); return; }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  if (kind === 'har') download(`supa-inspector-${stamp}.har`, toHar(list));
  else download(`supa-inspector-${stamp}.json`, { exportedAt: new Date().toISOString(), note: 'Credentials were redacted at capture time.', entries: list });
  toast(`Exported ${list.length} requests`, 'ok');
}

export function Toolbar() {
  const source = useStore((s) => s.source);
  const conn = useStore((s) => s.connection);
  const query = useStore((s) => s.query);
  const paused = useStore((s) => s.paused);
  const methodFilter = useStore((s) => s.methodFilter);
  const statusFilter = useStore((s) => s.statusFilter);
  const tick = useStore((s) => s.searchFocusTick);
  const search = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState(false);
  useEffect(() => { if (tick) { search.current?.focus(); search.current?.select(); } }, [tick]);

  return (
    <header className="toolbar">
      <div className="brand"><Icon.logo />Supa Inspector</div>
      <div className="seg" role="group" aria-label="Capture source">
        {(['extension', 'local', 'cloud'] as const).map((k) => (
          <button key={k} aria-pressed={source === k} onClick={() => source !== k && switchSource(k)}>{k === 'local' ? 'Local' : k[0].toUpperCase() + k.slice(1)}</button>
        ))}
      </div>
      <button className="btn ghost" onClick={() => setState({ section: 'connection' })} title={conn.message} style={{ maxWidth: 280 }}>
        <span className={`dot ${conn.state}`} />
        <span className="ellipsis dim">{conn.state === 'connected' ? 'Connected' : conn.state === 'connecting' ? 'Connecting…' : conn.state === 'signed-out' ? 'Signed out' : conn.state === 'unconfigured' ? 'Not configured' : conn.state === 'error' ? 'Disconnected' : 'Idle'}</span>
      </button>
      <span className="grow" />
      <div className="search">
        <Icon.search />
        <input ref={search} className="input" placeholder="Filter requests  (Ctrl+P)" value={query} aria-label="Filter requests"
          onChange={(e) => setState({ query: e.target.value, section: 'requests' })} onKeyDown={(e) => e.key === 'Escape' && (setState({ query: '' }), e.currentTarget.blur())} />
      </div>
      <select className="select" value={methodFilter ?? ''} onChange={(e) => setState({ methodFilter: e.target.value || null })} aria-label="Method filter">
        <option value="">Any method</option>{['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'HEAD'].map((m) => <option key={m}>{m}</option>)}
      </select>
      <select className="select" value={statusFilter} onChange={(e) => setState({ statusFilter: e.target.value as StatusFilter })} aria-label="Status filter">
        <option value="all">Any status</option><option value="2xx">2xx</option><option value="3xx">3xx</option><option value="4xx">4xx</option><option value="5xx">5xx</option><option value="error">Errors</option>
      </select>
      <button className={`btn icon${paused ? ' on' : ''}`} onClick={() => setState({ paused: !paused })} title={paused ? 'Resume recording' : 'Pause recording'} aria-pressed={paused}>{paused ? <Icon.play /> : <Icon.pause />}</button>
      <button className="btn icon" onClick={clearHistory} title="Clear history (keeps pinned)"><Icon.clear /></button>
      <button className="btn icon" onClick={() => setState((s) => ({ refreshTick: s.refreshTick + 1 }))} title="Refresh (Ctrl+R)"><Icon.refresh /></button>
      <div style={{ position: 'relative' }}>
        <button className="btn icon" onClick={() => setMenu(!menu)} title="Export" aria-expanded={menu}><Icon.download /></button>
        {menu && (
          <div className="popover" style={{ right: 0, top: 28, width: 190 }} onMouseLeave={() => setMenu(false)}>
            <div className="menu-item" onClick={() => { setMenu(false); exportRequests('har'); }}>Export as HAR</div>
            <div className="menu-item" onClick={() => { setMenu(false); exportRequests('json'); }}>Export as JSON</div>
          </div>
        )}
      </div>
      <button className="btn" onClick={() => setState({ paletteOpen: true })} title="Command palette"><span className="kbd">Ctrl K</span></button>
    </header>
  );
}
