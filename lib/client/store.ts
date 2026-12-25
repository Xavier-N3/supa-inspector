'use client';
import { useSyncExternalStore } from 'react';
import type { Category, Entry, InspectorSettings, RequestDraft, SourceKind } from '@/lib/types';
import { DEFAULT_SETTINGS } from '@/lib/types';

export type Section =
  | 'requests' | 'tables' | 'views' | 'functions' | 'relationships' | 'rls'
  | 'settings' | 'connection' | 'security';

export type LiveSource = Exclude<SourceKind, 'replay'>;
export type ConnState = 'idle' | 'connecting' | 'connected' | 'error' | 'signed-out' | 'unconfigured';
export type StatusFilter = 'all' | '2xx' | '3xx' | '4xx' | '5xx' | 'error';
export type InspectorTab = 'headers' | 'params' | 'request' | 'response' | 'timing' | 'raw' | 'edit';

export interface Toast { id: number; kind: 'info' | 'ok' | 'error'; text: string }

export interface State {
  entries: Entry[];            // newest first
  selectedId: string | null;
  inspectorTab: InspectorTab;
  category: Category;
  query: string;
  methodFilter: string | null;
  statusFilter: StatusFilter;
  section: Section;
  source: LiveSource;
  paused: boolean;
  connection: { state: ConnState; message?: string };
  settings: InspectorSettings;
  userEmail: string | null;
  draft: RequestDraft | null;
  paletteOpen: boolean;
  toasts: Toast[];
  searchFocusTick: number;
  refreshTick: number;
  targetsTick: number;
}

const initial: State = {
  entries: [],
  selectedId: null,
  inspectorTab: 'headers',
  category: 'all',
  query: '',
  methodFilter: null,
  statusFilter: 'all',
  section: 'requests',
  source: 'extension',
  paused: false,
  connection: { state: 'idle' },
  settings: DEFAULT_SETTINGS,
  userEmail: null,
  draft: null,
  paletteOpen: false,
  toasts: [],
  searchFocusTick: 0,
  refreshTick: 0,
  targetsTick: 0,
};

let state: State = initial;
const listeners = new Set<() => void>();

export const getState = () => state;
export function setState(patch: Partial<State> | ((s: State) => Partial<State>)) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }

export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state), () => sel(initial));
}

let pending: Entry[] = [];
let frame = 0;

export function addEntries(list: Entry[]) {
  if (!list.length || state.paused) return;
  pending.push(...list);
  if (frame) return;
  const run = () => {
    frame = 0;
    const incoming = pending; pending = [];
    setState((s) => ({ entries: mergeEntries(s.entries, incoming, s.settings.max_requests) }));
  };
  frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(run) : (setTimeout(run, 16) as unknown as number);
}

function mergeEntries(current: Entry[], incoming: Entry[], max: number): Entry[] {
  const byId = new Map<string, Entry>();
  for (const e of current) byId.set(e.id, e);
  for (const e of incoming) {
    const prev = byId.get(e.id);
    // Never replace a full record with a summary.
    byId.set(e.id, prev && prev.hasDetail && !e.hasDetail ? { ...prev, pinned: e.pinned } : e);
  }
  const all = [...byId.values()].sort((a, b) => b.ts - a.ts);
  if (all.length <= max) return all;
  const kept: Entry[] = [];
  let unpinned = 0;
  for (const e of all) {
    if (e.pinned) kept.push(e);
    else if (unpinned < max) { kept.push(e); unpinned++; }
  }
  return kept;
}

export function replaceEntry(e: Entry) {
  setState((s) => ({ entries: s.entries.map((x) => (x.id === e.id ? e : x)) }));
}

export function clearEntries(includePinned = false) {
  pending = [];
  setState((s) => ({
    entries: includePinned ? [] : s.entries.filter((e) => e.pinned),
    selectedId: includePinned ? null : s.selectedId && s.entries.find((e) => e.id === s.selectedId)?.pinned ? s.selectedId : null,
  }));
}

export function matchesCategory(e: Entry, c: Category) {
  switch (c) {
    case 'all': return true;
    case 'pinned': return e.pinned;
    case 'fetch': return e.transport === 'fetch' || e.transport === 'replay';
    case 'xhr': return e.transport === 'xhr';
    case 'realtime': return e.supabase?.apiType === 'realtime' || e.transport === 'websocket';
    default: return e.supabase?.apiType === c;
  }
}

export function matchesStatus(e: Entry, f: StatusFilter) {
  if (f === 'all') return true;
  if (f === 'error') return !!e.error || e.status === 0 || e.status >= 400;
  const d = Math.floor(e.status / 100);
  return `${d}xx` === f;
}

export function filterEntries(entries: Entry[], s: Pick<State, 'category' | 'query' | 'methodFilter' | 'statusFilter'>) {
  const q = s.query.trim().toLowerCase();
  const terms = q ? q.split(/\s+/) : [];
  return entries.filter((e) => {
    if (!matchesCategory(e, s.category)) return false;
    if (s.methodFilter && e.method !== s.methodFilter) return false;
    if (!matchesStatus(e, s.statusFilter)) return false;
    if (!terms.length) return true;
    const hay = `${e.method} ${e.status} ${e.url} ${e.supabase?.resource ?? ''} ${e.supabase?.apiType ?? ''}`.toLowerCase();
    return terms.every((t) => {
      const [k, v] = t.includes(':') ? t.split(':', 2) : [null, t];
      if (k === 'status') return String(e.status).startsWith(v.replace(/x+$/, ''));
      if (k === 'method') return e.method.toLowerCase() === v;
      if (k === 'api' || k === 'type') return (e.supabase?.apiType ?? e.transport) === v;
      return hay.includes(t);
    });
  });
}

let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'info') {
  const id = ++toastId;
  setState((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, text }] }));
  setTimeout(() => setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'error' ? 7000 : 3000);
}
