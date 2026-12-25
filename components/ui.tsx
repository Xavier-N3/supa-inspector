'use client';
import { useEffect, useRef, type ReactNode } from 'react';
import type { ApiType } from '@/lib/types';
import { statusClass } from '@/lib/client/format';

export const API_LABEL: Record<ApiType, string> = {
  rest: 'REST', rpc: 'RPC', auth: 'Auth', storage: 'Storage', realtime: 'Realtime', functions: 'Functions', graphql: 'GraphQL', other: 'Supabase',
};

export function Lane({ api }: { api?: ApiType | null }) {
  return <span className={`lane lane-${api ?? 'none'}`} aria-hidden />;
}

export function ApiChip({ api }: { api?: ApiType | null }) {
  if (!api) return <span className="chip">HTTP</span>;
  return <span className="chip"><Lane api={api} />{API_LABEL[api]}</span>;
}

export function Status({ status, error }: { status: number; error?: string | null }) {
  return <span className={`st ${statusClass(status, error)}`}>{error && !status ? 'ERR' : status || '—'}</span>;
}

export function Method({ m }: { m: string }) {
  return <span className={`m-${m}`}>{m}</span>;
}

export function OpBadge({ op }: { op: 'read' | 'write' | 'delete' }) {
  return <span className={`op ${op}`}>{op.toUpperCase()}</span>;
}

export function Val({ v }: { v: string }) {
  if (!v.includes('[REDACTED')) return <>{v}</>;
  const parts = v.split(/(\[REDACTED[^\]]*\])/g);
  return <>{parts.map((p, i) => (p.startsWith('[REDACTED') ? <span key={i} className="redacted" title="Redacted before capture">{p}</span> : p))}</>;
}

export function Empty({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return <div className="empty">{icon}<h3>{title}</h3>{children}</div>;
}

export function Banner({ kind = 'info', children }: { kind?: 'info' | 'error' | 'warn' | 'ok'; children: ReactNode }) {
  return <div className={`banner ${kind === 'info' ? '' : kind}`} role={kind === 'error' ? 'alert' : undefined}>{children}</div>;
}

export function Modal({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, textarea, select, button')?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); prev?.focus?.(); };
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" ref={ref} style={wide ? { width: 'min(860px, 94vw)' } : undefined}>
        <div className="modal-head"><h2>{title}</h2><span className="grow" /><button className="btn ghost icon" onClick={onClose} aria-label="Close">×</button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

const P = { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
export const Icon = {
  search: () => <svg {...P} width={12} height={12}><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" /></svg>,
  pause: () => <svg {...P}><path d="M5.5 3.5v9M10.5 3.5v9" /></svg>,
  play: () => <svg {...P}><path d="M5 3.5v9l7-4.5z" /></svg>,
  clear: () => <svg {...P}><circle cx="8" cy="8" r="5.5" /><path d="m4.2 11.8 7.6-7.6" /></svg>,
  refresh: () => <svg {...P}><path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3" /></svg>,
  download: () => <svg {...P}><path d="M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13.5h10" /></svg>,
  pin: () => <svg {...P}><path d="M6 2.5h4l-.5 4 2 2v1H4.5v-1l2-2zM8 9.5v4" /></svg>,
  copy: () => <svg {...P}><rect x="5.5" y="5.5" width="8" height="8" rx="1" /><path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" /></svg>,
  trash: () => <svg {...P}><path d="M3 4.5h10M6.5 4.5v-2h3v2M4.5 4.5l.5 9h6l.5-9" /></svg>,
  edit: () => <svg {...P}><path d="M10.5 2.5l3 3-8 8h-3v-3z" /></svg>,
  plus: () => <svg {...P}><path d="M8 3v10M3 8h10" /></svg>,
  close: () => <svg {...P}><path d="m4 4 8 8M12 4l-8 8" /></svg>,
  logo: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      <path d="M9 1 3 9h4.5L7 15l6-8H8.5z" fill="#3ecf8e" />
      <circle cx="11.5" cy="11.5" r="3" fill="none" stroke="#7aa2f7" strokeWidth="1.5" />
      <path d="m13.7 13.7 1.8 1.8" stroke="#7aa2f7" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  ),
};
