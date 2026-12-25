'use client';
import { useEffect } from 'react';
import { activeSource, switchSource } from '@/lib/client/sources';
import { getState, setState, toast, useStore, type LiveSource } from '@/lib/client/store';
import { api, inspectorSupabase } from '@/lib/client/supabase';
import { DEFAULT_SETTINGS, type InspectorSettings } from '@/lib/types';
import { CommandPalette } from './CommandPalette';
import { FunctionsView, RelationsView, RlsViewer, SchemaViewer } from './db/DatabaseViews';
import { Inspector } from './Inspector';
import { ConnectionPage } from './pages/ConnectionPage';
import { SecurityPage } from './pages/SecurityPage';
import { applySettings, loadLocalSettings, SettingsPage } from './pages/SettingsPage';
import { RequestList, useFilteredCount } from './RequestList';
import { Sidebar } from './Sidebar';
import { Splitter, usePaneWidth } from './Splitter';
import { Toolbar } from './Toolbar';

function useBoot() {
  useEffect(() => {
    applySettings({ ...DEFAULT_SETTINGS, ...loadLocalSettings() });
    const saved = localStorage.getItem('si.source') as LiveSource | null;
    switchSource(saved === 'cloud' || saved === 'local' || saved === 'extension' ? saved : 'extension');

    const sb = inspectorSupabase();
    if (!sb) return;
    const onSession = (email: string | null) => {
      const was = getState().userEmail;
      setState({ userEmail: email });
      if (email && !was) {
        api<{ settings: InspectorSettings }>('/api/settings').then((r) => applySettings({ ...DEFAULT_SETTINGS, ...r.settings }), () => {});
        if (getState().source === 'cloud') switchSource('cloud');
      }
    };
    sb.auth.getSession().then(({ data }) => onSession(data.session?.user.email ?? null));
    const { data } = sb.auth.onAuthStateChange((_e, s) => onSession(s?.user.email ?? null));
    return () => data.subscription.unsubscribe();
  }, []);

  const refreshTick = useStore((s) => s.refreshTick);
  useEffect(() => {
    if (refreshTick) activeSource()?.refresh().catch((e) => toast((e as Error).message, 'error'));
  }, [refreshTick]);
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'k') { e.preventDefault(); setState((s) => ({ paletteOpen: !s.paletteOpen })); return; }
      if (mod && k === 'p') { e.preventDefault(); setState((s) => ({ section: 'requests', searchFocusTick: s.searchFocusTick + 1 })); return; }
      if (mod && k === 'r' && !e.shiftKey) { e.preventDefault(); setState((s) => ({ refreshTick: s.refreshTick + 1 })); toast('Refreshing…'); return; }
      if (e.key === 'Escape') {
        const s = getState();
        const tag = (e.target as HTMLElement)?.tagName;
        if (s.paletteOpen) setState({ paletteOpen: false });
        else if (s.selectedId && tag !== 'INPUT' && tag !== 'TEXTAREA') setState({ selectedId: null });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

function RequestsView() {
  const selectedId = useStore((s) => s.selectedId);
  const [listW, setListW] = usePaneWidth('list', 560, 320, 1400);
  return (
    <>
      <section className="pane" style={selectedId ? { width: listW, flex: 'none' } : { flex: 1 }} aria-label="Request list">
        <RequestList />
      </section>
      {selectedId && (
        <>
          <Splitter width={listW} onResize={setListW} label="Resize request list" />
          <section className="pane grow" aria-label="Request inspector"><Inspector /></section>
        </>
      )}
    </>
  );
}

function StatusBar() {
  const total = useStore((s) => s.entries.length);
  const shown = useFilteredCount();
  const source = useStore((s) => s.source);
  const settings = useStore((s) => s.settings);
  const paused = useStore((s) => s.paused);
  return (
    <footer className="statusbar">
      <span>{shown === total ? `${total} requests` : `${shown} of ${total} requests`}</span>
      <span>max {settings.max_requests}</span>
      {paused && <span style={{ color: 'var(--warn)' }}>recording paused</span>}
      <span className="sep" />
      <span>{source === 'cloud' ? 'Cloud · redacted data stored in your inspector project' : source === 'local' ? 'Local bridge · data stays on this machine' : 'Extension · data stays in this browser'}</span>
      <span><span className="kbd">Ctrl K</span> commands</span>
    </footer>
  );
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return <div className="toasts" aria-live="polite">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}</div>;
}

export function AppShell() {
  useBoot();
  useShortcuts();
  const section = useStore((s) => s.section);
  return (
    <div className="shell">
      <Toolbar />
      <div className="main">
        <Sidebar />
        <main className="main grow" style={{ minWidth: 0 }}>
          {section === 'requests' && <RequestsView />}
          {section === 'tables' && <RelationsView kind="tables" />}
          {section === 'views' && <RelationsView kind="views" />}
          {section === 'functions' && <FunctionsView />}
          {section === 'relationships' && <SchemaViewer />}
          {section === 'rls' && <RlsViewer />}
          {section === 'connection' && <ConnectionPage />}
          {section === 'settings' && <SettingsPage />}
          {section === 'security' && <SecurityPage />}
        </main>
      </div>
      <StatusBar />
      <CommandPalette />
      <Toasts />
    </div>
  );
}
