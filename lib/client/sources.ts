'use client';
import type { CapturedEntry, Entry, SourceKind } from '@/lib/types';
import { core } from './core';
import { addEntries, clearEntries, getState, replaceEntry, setState, type ConnState, type LiveSource } from './store';
import { api, ApiError, cloudConfigured, inspectorSupabase } from './supabase';

export interface Source {
  kind: LiveSource;
  start(): void;
  stop(): void;
  refresh(): Promise<void>;
  clear(includePinned: boolean): Promise<void>;
  loadDetail(id: string): Promise<Entry | null>;
  setPinned(id: string, pinned: boolean): Promise<void>;
  remove(id: string): Promise<void>;
}

function toEntry(e: CapturedEntry, source: SourceKind): Entry {
  const s = core.sanitizeEntry(e, { maxBody: getState().settings.max_body_bytes });
  return { ...s, id: s.id || crypto.randomUUID(), pinned: false, hasDetail: true, source };
}

const conn = (state: ConnState, message?: string) => setState({ connection: { state, message } });

class CloudSource implements Source {
  kind = 'cloud' as const;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private cursor: string | null = null;
  private running = false;
  private failures = 0;

  start() {
    if (!cloudConfigured()) { conn('unconfigured', 'Cloud mode is not configured on this deployment. See README → Environment variables.'); return; }
    this.running = true;
    this.cursor = null;
    conn('connecting', 'Loading history…');
    this.tick();
  }
  stop() { this.running = false; if (this.timer) clearTimeout(this.timer); }

  private async tick() {
    if (!this.running) return;
    try {
      const qs = new URLSearchParams({ limit: String(this.cursor ? 500 : getState().settings.max_requests) });
      if (this.cursor) qs.set('since', this.cursor);
      const res = await api<{ entries: Entry[]; cursor: string | null }>(`/api/requests?${qs}`);
      if (res.cursor) this.cursor = res.cursor;
      addEntries(res.entries);
      this.failures = 0;
      if (getState().connection.state !== 'connected') conn('connected', 'Polling cloud history every 2 s');
    } catch (err) {
      this.failures++;
      if (err instanceof ApiError && (err.status === 401)) { conn('signed-out', err.message); this.stop(); return; }
      if (err instanceof ApiError && err.status === 503) { conn('unconfigured', err.message); this.stop(); return; }
      conn('error', err instanceof Error ? err.message : 'Polling failed');
    }
    const delay = Math.min(30000, 2000 * 2 ** Math.min(this.failures, 4));
    this.timer = setTimeout(() => this.tick(), delay);
  }

  async refresh() { this.stop(); clearEntries(false); this.start(); }
  async clear(includePinned: boolean) { await api(`/api/requests${includePinned ? '?all=1' : ''}`, { method: 'DELETE' }); clearEntries(includePinned); }
  async loadDetail(id: string) {
    const { entry } = await api<{ entry: Entry }>(`/api/requests/${id}`);
    replaceEntry(entry);
    return entry;
  }
  async setPinned(id: string, pinned: boolean) {
    await api(`/api/requests/${id}`, { method: 'PATCH', body: JSON.stringify({ pinned }) });
  }
  async remove(id: string) { await api(`/api/requests/${id}`, { method: 'DELETE' }); }
}

export function bridgeConfig() {
  if (typeof window === 'undefined') return { url: 'http://127.0.0.1:8787', token: '' };
  return {
    url: localStorage.getItem('si.bridge.url') || 'http://127.0.0.1:8787',
    token: localStorage.getItem('si.bridge.token') || '',
  };
}
export function saveBridgeConfig(url: string, token: string) {
  localStorage.setItem('si.bridge.url', url.replace(/\/$/, ''));
  localStorage.setItem('si.bridge.token', token.trim());
}

class LocalSource implements Source {
  kind = 'local' as const;
  private es: EventSource | null = null;

  start() {
    const { url, token } = bridgeConfig();
    if (!token) { conn('error', 'Local bridge token missing. Run `npm run bridge`, then paste the token in Connection → Local bridge.'); return; }
    conn('connecting', `Connecting to ${url}…`);
    let opened = false;
    try {
      this.es = new EventSource(`${url}/events?token=${encodeURIComponent(token)}`);
    } catch {
      conn('error', `Invalid bridge URL: ${url}`); return;
    }
    this.es.addEventListener('hello', () => { opened = true; conn('connected', `Local bridge at ${url} — data stays on this machine`); });
    this.es.addEventListener('entries', (ev) => {
      try { addEntries((JSON.parse((ev as MessageEvent).data) as CapturedEntry[]).map((e) => toEntry(e, 'local'))); } catch { }
    });
    this.es.addEventListener('cleared', () => clearEntries(false));
    this.es.onerror = async () => {
      const reason = await fetch(`${url}/health`).then((r) => r.ok ? 'token' : 'down', () => 'down');
      conn('error', reason === 'down'
        ? `Local bridge unavailable at ${url}. Start it with \`npm run bridge\`. Retrying…`
        : opened ? 'Lost connection to the local bridge. Retrying…' : 'The local bridge rejected the token. Copy the token printed by `npm run bridge`.');
      if (reason === 'token' && !opened) this.stop();
    };
  }
  stop() { this.es?.close(); this.es = null; }
  async refresh() { this.stop(); clearEntries(false); this.start(); }
  async clear(includePinned: boolean) {
    const { url, token } = bridgeConfig();
    await fetch(`${url}/requests`, { method: 'DELETE', headers: { 'x-supa-inspector-token': token } }).catch(() => {});
    clearEntries(includePinned);
  }
  async loadDetail() { return null; }
  async setPinned() { }
  async remove() { }
}

export interface ExtensionTarget { tabId: number; title: string; url: string; enabled: boolean }
type ReplayResult = { entry?: CapturedEntry; error?: string; credentialsUsed?: string[] };

class ExtensionSource implements Source {
  kind = 'extension' as const;
  private onMsg = (ev: MessageEvent) => this.handle(ev);
  private helloTimer: ReturnType<typeof setTimeout> | null = null;
  private waiters = new Map<string, (r: ReplayResult) => void>();
  targets: ExtensionTarget[] = [];

  start() {
    window.addEventListener('message', this.onMsg);
    conn('connecting', 'Looking for the Supa Inspector extension…');
    this.post({ type: 'hello' });
    this.helloTimer = setTimeout(() => {
      conn('error', 'Extension not detected on this page. Install it, open its popup, and click "Connect this dashboard".');
    }, 1200);
  }
  stop() { window.removeEventListener('message', this.onMsg); if (this.helloTimer) clearTimeout(this.helloTimer); }

  private post(msg: Record<string, unknown>) {
    window.postMessage({ __supaInspectorDash: true, ...msg }, window.location.origin);
  }

  private handle(ev: MessageEvent) {
    if (ev.source !== window || ev.origin !== window.location.origin) return;
    const d = ev.data;
    if (!d || d.__supaInspectorExtToDash !== true) return;
    switch (d.type) {
      case 'hello':
      case 'targets':
        if (this.helloTimer) { clearTimeout(this.helloTimer); this.helloTimer = null; }
        this.targets = Array.isArray(d.targets) ? d.targets : [];
        setState({ targetsTick: getState().targetsTick + 1 });
        const active = this.targets.filter((t) => t.enabled);
        conn('connected', active.length
          ? `Extension capturing ${active.length} tab${active.length > 1 ? 's' : ''}: ${active.map((t) => hostname(t.url)).join(', ')}`
          : 'Extension connected. Pick a target tab in the extension popup to start capturing.');
        break;
      case 'capture':
        if (Array.isArray(d.entries)) addEntries(d.entries.map((e: CapturedEntry) => toEntry(e, 'extension')));
        break;
      case 'disconnected':
        conn('error', 'The extension disconnected (it may have been reloaded or disabled). Reload this page to reconnect.');
        break;
      case 'replay-result': {
        const w = this.waiters.get(d.reqId);
        if (w) { this.waiters.delete(d.reqId); w(d.result || { error: 'Empty replay result' }); }
        break;
      }
    }
  }

  configure(scope: 'supabase' | 'all', maxBodyBytes: number) { this.post({ type: 'config', scope, maxBodyBytes }); }

  replay(tabId: number, request: { method: string; url: string; headers: Record<string, string>; body?: string }): Promise<ReplayResult> {
    const reqId = crypto.randomUUID();
    return new Promise((resolve) => {
      this.waiters.set(reqId, resolve);
      this.post({ type: 'replay', reqId, tabId, request });
      setTimeout(() => {
        if (this.waiters.delete(reqId)) resolve({ error: 'Replay timed out after 30 s. Is the target tab still open and capturing?' });
      }, 30000);
    });
  }

  async refresh() { this.post({ type: 'hello' }); }
  async clear(includePinned: boolean) { clearEntries(includePinned); }
  async loadDetail() { return null; }
  async setPinned() { }
  async remove() { }
}

function hostname(u: string) { try { return new URL(u).host; } catch { return u; } }

let current: Source | null = null;
export const extensionSource = typeof window !== 'undefined' ? new ExtensionSource() : (null as unknown as ExtensionSource);

export function activeSource() { return current; }

export function switchSource(kind: LiveSource) {
  current?.stop();
  if (kind !== 'extension') extensionSource?.stop();
  clearEntries(true);
  current = kind === 'cloud' ? new CloudSource() : kind === 'local' ? new LocalSource() : extensionSource;
  localStorage.setItem('si.source', kind);
  setState({ source: kind, selectedId: null });
  current.start();
}

export async function signOut() {
  await inspectorSupabase()?.auth.signOut();
  setState({ userEmail: null });
  if (getState().source === 'cloud') switchSource('cloud');
}
