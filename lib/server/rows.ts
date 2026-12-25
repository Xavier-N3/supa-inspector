import 'server-only';
import type { CapturedEntry, Entry } from '@/lib/types';

export function entryToRow(e: CapturedEntry, userId: string, sessionId: string) {
  let host: string | null = null, path: string | null = null;
  try { const u = new URL(e.url); host = u.host; path = u.pathname; } catch { }
  return {
    user_id: userId,
    session_id: sessionId,
    client_id: e.id,
    captured_at: new Date(e.ts).toISOString(),
    transport: e.transport,
    method: e.method,
    url: e.url,
    host, path,
    status: Math.trunc(e.status),
    status_text: e.statusText,
    duration_ms: e.durationMs,
    page_origin: e.pageOrigin,
    api_type: e.supabase?.apiType ?? null,
    project_ref: e.supabase?.projectRef ?? null,
    project_url: e.supabase?.projectUrl ?? null,
    resource: e.supabase?.resource ?? null,
    request_headers: e.requestHeaders,
    response_headers: e.responseHeaders,
    request_body: e.requestBody,
    request_body_truncated: e.requestBodyTruncated,
    request_size: Math.min(e.requestSize, 2 ** 31 - 1),
    response_body: e.responseBody,
    response_body_truncated: e.responseBodyTruncated,
    response_size: Math.min(e.responseSize, 2 ** 31 - 1),
    body_note: e.bodyNote,
    error: e.error,
    flags: e.flags,
    timing: e.timing,
  };
}

export const SUMMARY_COLUMNS =
  'id,client_id,captured_at,created_at,transport,method,url,status,status_text,duration_ms,page_origin,api_type,project_ref,project_url,resource,request_size,response_size,request_body_truncated,response_body_truncated,error,flags,pinned';

type Row = Record<string, any>;

export function rowToEntry(r: Row, withDetail: boolean): Entry {
  const apiType = r.api_type;
  return {
    id: r.id,
    ts: Date.parse(r.captured_at),
    transport: r.transport,
    method: r.method,
    url: r.url,
    status: r.status,
    statusText: r.status_text,
    durationMs: r.duration_ms,
    pageOrigin: r.page_origin,
    requestHeaders: withDetail ? r.request_headers ?? {} : {},
    responseHeaders: withDetail ? r.response_headers ?? {} : {},
    requestBody: withDetail ? r.request_body : null,
    requestBodyTruncated: !!r.request_body_truncated,
    requestSize: r.request_size ?? 0,
    responseBody: withDetail ? r.response_body : null,
    responseBodyTruncated: !!r.response_body_truncated,
    responseSize: r.response_size ?? 0,
    bodyNote: withDetail ? r.body_note : null,
    error: r.error,
    supabase: apiType ? {
      isSupabase: true, hosted: !!r.project_ref, projectRef: r.project_ref, projectUrl: r.project_url,
      apiType, resource: r.resource, endpoint: safePath(r.url),
    } : null,
    flags: r.flags ?? [],
    timing: withDetail ? r.timing ?? { start: 0, ttfb: null, end: null } : { start: 0, ttfb: null, end: null },
    pinned: !!r.pinned,
    hasDetail: withDetail,
    source: 'cloud',
  };
}

function safePath(u: string) { try { return new URL(u).pathname; } catch { return u; } }
