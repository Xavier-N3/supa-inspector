export type ApiType = 'rest' | 'rpc' | 'auth' | 'storage' | 'realtime' | 'functions' | 'graphql' | 'other';
export type Transport = 'fetch' | 'xhr' | 'websocket' | 'replay';

export interface SupabaseInfo {
  isSupabase: boolean;
  hosted: boolean;
  projectRef: string | null;
  projectUrl: string;
  apiType: ApiType;
  resource: string | null;
  endpoint: string;
}

export interface CapturedEntry {
  id: string | null;
  ts: number;
  transport: Transport;
  method: string;
  url: string;
  status: number;
  statusText: string | null;
  durationMs: number;
  pageOrigin: string | null;
  requestHeaders: Record<string, string>;
  responseHeaders: Record<string, string>;
  requestBody: string | null;
  requestBodyTruncated: boolean;
  requestSize: number;
  responseBody: string | null;
  responseBodyTruncated: boolean;
  responseSize: number;
  bodyNote: string | null;
  error: string | null;
  supabase: SupabaseInfo | null;
  flags: string[];
  timing: { start: number; ttfb: number | null; end: number | null };
}

export interface Entry extends CapturedEntry {
  id: string;
  pinned: boolean;
  hasDetail: boolean;
  source: SourceKind;
}

export type SourceKind = 'cloud' | 'local' | 'extension' | 'replay';

export type Category = 'all' | 'fetch' | 'xhr' | 'rest' | 'rpc' | 'auth' | 'storage' | 'realtime' | 'functions' | 'pinned';

export interface RequestDraft {
  method: string;
  url: string;
  headers: { key: string; value: string; enabled: boolean }[];
  body: string;
}

export interface Template extends RequestDraft { id: string; name: string; created_at?: string }

export interface InspectorSettings {
  max_requests: number;
  retention_days: number;
  capture_scope: 'supabase' | 'all';
  max_body_bytes: number;
}

export const DEFAULT_SETTINGS: InspectorSettings = {
  max_requests: 500,
  retention_days: 7,
  capture_scope: 'supabase',
  max_body_bytes: 65536,
};
