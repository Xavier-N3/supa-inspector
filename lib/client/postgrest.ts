'use client';
import type { Entry } from '@/lib/types';
import { core } from './core';
import { addEntries } from './store';

export interface DbCreds { url: string; key: string; accessToken?: string }

export interface Column {
  name: string; type: string; format?: string; nullable: boolean; default: string | null;
  pk: boolean; fk: { table: string; column: string } | null; description?: string; maxLength?: number;
}
export interface Policy { name: string; command: string; permissive: string; roles: string[]; using: string | null; with_check: string | null }
export interface Index { name: string; unique: boolean; primary: boolean; definition: string }
export interface Relation {
  name: string;
  schema: string;
  kind: 'table' | 'view' | 'materialized_view' | 'foreign_table' | 'relation';
  writable: boolean;
  columns: Column[];
  pk: string[];
  fks: { columns: string[]; table: string; foreignColumns: string[] }[];
  comment?: string | null;
  rlsEnabled?: boolean;
  policies?: Policy[];
  indexes?: Index[];
}
export interface DbFunction { name: string; params: { name: string; type: string; required: boolean }[]; description?: string }
export interface SchemaModel {
  relations: Relation[];
  functions: DbFunction[];
  metadata: 'installed' | 'missing' | 'denied';
  metadataMessage?: string;
  loadedAt: number;
}

function jwtClaims(t: string): Record<string, any> | null {
  const p = t.split('.');
  if (p.length !== 3) return null;
  try { return JSON.parse(atob(p[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch { return null; }
}

export function validateCreds(c: DbCreds): string | null {
  let u: URL;
  try { u = new URL(c.url); } catch { return 'Project URL must be a full URL, for example https://abcdefghijklmnopqrst.supabase.co'; }
  if (!/^https?:$/.test(u.protocol)) return 'Project URL must start with https:// (or http:// for local Supabase).';
  if (u.pathname !== '/' && u.pathname !== '') return 'Use the project root URL without a path (no /rest/v1).';
  const key = c.key.trim();
  if (!key) return 'An anon or publishable key is required.';
  if (key.startsWith('sb_secret_')) return 'Secret keys bypass Row Level Security and are never accepted here. Use the publishable (anon) key.';
  const claims = jwtClaims(key);
  if (key.startsWith('eyJ') && !claims) return 'The API key looks like a JWT but could not be decoded.';
  if (claims?.role === 'service_role') return 'That is a service_role key. It bypasses RLS and must never be used in a browser. Use the anon key.';
  if (c.accessToken) {
    const t = jwtClaims(c.accessToken.trim());
    if (!t) return 'The user access token must be a JWT (copy session.access_token from your app).';
    if (t.role === 'service_role') return 'The access token has role service_role. Only user tokens are accepted.';
    if (t.exp && t.exp * 1000 < Date.now()) return 'The user access token has expired. Sign in to your app again and copy a fresh one.';
  }
  return null;
}

export function describeCreds(c: DbCreds) {
  if (!c.accessToken) return 'anon (no user)';
  const t = jwtClaims(c.accessToken);
  return `${t?.role ?? 'user'}${t?.email ? ` (${t.email})` : ''}`;
}

const KEY = 'si.db.creds';
// sessionStorage: cleared when this tab closes. Never localStorage, never server.
export function loadCreds(): DbCreds | null {
  try { const v = sessionStorage.getItem(KEY); return v ? JSON.parse(v) : null; } catch { return null; }
}
export function saveCreds(c: DbCreds | null) {
  if (c) sessionStorage.setItem(KEY, JSON.stringify(c)); else sessionStorage.removeItem(KEY);
}

function authHeaders(c: DbCreds): Record<string, string> {
  const h: Record<string, string> = { apikey: c.key.trim() };
  if (c.accessToken) h.Authorization = `Bearer ${c.accessToken.trim()}`;
  else if (c.key.startsWith('eyJ')) h.Authorization = `Bearer ${c.key.trim()}`;
  return h;
}

export class DbError extends Error {
  constructor(message: string, public status: number, public detail?: unknown) { super(message); }
}

export interface DbResponse<T = any> { data: T; status: number; headers: Headers; method: string; url: string }

async function request<T = any>(c: DbCreds, method: string, path: string, opts: { body?: unknown; headers?: Record<string, string> } = {}): Promise<DbResponse<T>> {
  const url = c.url.replace(/\/$/, '') + path;
  const headers = { ...authHeaders(c), ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...opts.headers };
  const body = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
  const t0 = performance.now(), ts = Date.now();
  let res: Response;
  try {
    res = await fetch(url, { method, headers, body });
  } catch {
    record({ method, url, headers, body, status: 0, t0, ts, error: 'Network error or CORS rejection' });
    throw new DbError(`Could not reach ${c.url}. Check the project URL. If it is correct, the browser blocked the request (CORS) or the project is paused.`, 0);
  }
  const text = await res.text();
  const resHeaders: Record<string, string> = {};
  res.headers.forEach((v, k) => { resHeaders[k] = v; });
  record({ method, url, headers, body, status: res.status, t0, ts, resHeaders, resBody: text });
  let data: any = null;
  if (text) { try { data = JSON.parse(text); } catch { data = text; } }
  if (!res.ok) throw new DbError(explain(res.status, data), res.status, data);
  return { data, status: res.status, headers: res.headers, method, url };
}

function record(r: { method: string; url: string; headers: Record<string, string>; body?: string; status: number; t0: number; ts: number; resHeaders?: Record<string, string>; resBody?: string; error?: string }) {
  const s = core.sanitizeEntry({
    id: crypto.randomUUID(), ts: r.ts, transport: 'replay', method: r.method, url: r.url, status: r.status,
    durationMs: performance.now() - r.t0, requestHeaders: r.headers, responseHeaders: r.resHeaders ?? {},
    requestBody: r.body ?? null, responseBody: r.resBody ?? null, error: r.error ?? null, flags: ['explorer'],
    pageOrigin: location.origin, timing: { start: 0, ttfb: null, end: performance.now() - r.t0 },
  });
  addEntries([{ ...s, id: s.id!, pinned: false, hasDetail: true, source: 'replay' } as Entry]);
}

function explain(status: number, data: any): string {
  const msg = data && typeof data === 'object' ? [data.message, data.hint, data.details].filter(Boolean).join(' — ') : '';
  const code = data?.code ? ` [${data.code}]` : '';
  if (status === 401) return `Unauthorized${code}: ${msg || 'the API key or access token was rejected.'} Check that the key belongs to this project and the token has not expired.`;
  if (status === 403 || data?.code === '42501') return `Permission denied${code}: ${msg || 'the current role is not allowed to do this.'} This is RLS or a GRANT working as intended.`;
  if (status === 404 && data?.code === 'PGRST205') return `Table not found in the exposed schema${code}. ${msg}`;
  if (status === 404) return `Not found${code}. ${msg}`;
  return `HTTP ${status}${code}${msg ? `: ${msg}` : ''}`;
}

function parseOpenApi(spec: any): { relations: Relation[]; functions: DbFunction[] } {
  const defs = spec?.definitions ?? {};
  const paths = spec?.paths ?? {};
  const relations: Relation[] = Object.entries<any>(defs).map(([name, def]) => {
    const required = new Set<string>(def.required ?? []);
    const columns: Column[] = Object.entries<any>(def.properties ?? {}).map(([col, p]) => {
      const desc: string = p.description ?? '';
      const fk = desc.match(/<fk table='([^']+)' column='([^']+)'\/>/);
      return {
        name: col, type: p.format || p.type || 'unknown', format: p.format, nullable: !required.has(col),
        default: p.default !== undefined ? String(p.default) : null, pk: desc.includes('<pk/>'),
        fk: fk ? { table: fk[1], column: fk[2] } : null, maxLength: p.maxLength,
        description: desc.replace(/Note:\n?|This is a (Primary|Foreign) Key[^<]*<[^>]+>\.?/g, '').trim() || undefined,
      };
    });
    const ops = paths[`/${name}`] ?? {};
    const writable = !!(ops.post || ops.patch || ops.delete);
    const fks = columns.filter((c) => c.fk).map((c) => ({ columns: [c.name], table: c.fk!.table, foreignColumns: [c.fk!.column] }));
    return {
      name, schema: 'public', kind: writable ? 'table' : 'view', writable, columns,
      pk: columns.filter((c) => c.pk).map((c) => c.name), fks, comment: def.description ?? null,
    } satisfies Relation;
  });
  const functions: DbFunction[] = Object.entries<any>(paths)
    .filter(([p]) => p.startsWith('/rpc/'))
    .map(([p, ops]) => {
      const op = ops.post ?? ops.get ?? {};
      const bodyParam = (op.parameters ?? []).find((x: any) => x.in === 'body');
      const schema = bodyParam?.schema ?? {};
      const req = new Set<string>(schema.required ?? []);
      return {
        name: p.slice(5),
        description: op.summary ?? op.description,
        params: Object.entries<any>(schema.properties ?? {}).map(([n, s]) => ({ name: n, type: s.format || s.type || 'unknown', required: req.has(n) })),
      };
    })
    .filter((f) => f.name !== 'supa_inspector_metadata');
  return { relations: relations.sort((a, b) => a.name.localeCompare(b.name)), functions: functions.sort((a, b) => a.name.localeCompare(b.name)) };
}

function mergeMetadata(base: Relation[], meta: any): Relation[] {
  const byName = new Map(base.map((r) => [r.name, r]));
  for (const t of meta?.tables ?? []) {
    const existing = byName.get(t.name);
    const pk: string[] = t.primary_key ?? [];
    const fkCols = new Map<string, { table: string; column: string }>();
    for (const fk of t.foreign_keys ?? []) (fk.columns ?? []).forEach((c: string, i: number) => fkCols.set(c, { table: fk.foreign_table, column: fk.foreign_columns?.[i] }));
    const columns: Column[] = (t.columns ?? []).map((c: any) => ({
      name: c.name, type: c.type, nullable: c.nullable, default: c.default, pk: pk.includes(c.name), fk: fkCols.get(c.name) ?? null,
      description: existing?.columns.find((x) => x.name === c.name)?.description, format: existing?.columns.find((x) => x.name === c.name)?.format,
    }));
    byName.set(t.name, {
      name: t.name, schema: t.schema, kind: t.kind ?? 'table',
      writable: existing ? existing.writable : t.kind === 'table',
      columns, pk,
      fks: (t.foreign_keys ?? []).map((f: any) => ({ columns: f.columns ?? [], table: f.foreign_table, foreignColumns: f.foreign_columns ?? [] })),
      comment: t.comment ?? existing?.comment, rlsEnabled: t.rls_enabled, policies: t.policies ?? [], indexes: t.indexes ?? [],
    });
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function loadSchema(c: DbCreds): Promise<SchemaModel> {
  let relations: Relation[] = [], functions: DbFunction[] = [];
  let openApiError: DbError | null = null;
  try {
    const { data } = await request(c, 'GET', '/rest/v1/', { headers: { Accept: 'application/openapi+json' } });
    ({ relations, functions } = parseOpenApi(data));
  } catch (e) {
    if (e instanceof DbError && e.status === 0) throw e;
    openApiError = e as DbError;
  }

  let metadata: SchemaModel['metadata'] = 'missing';
  let metadataMessage: string | undefined;
  try {
    const { data } = await request(c, 'POST', '/rest/v1/rpc/supa_inspector_metadata', { body: { p_schemas: ['public'] } });
    relations = mergeMetadata(relations, data);
    metadata = 'installed';
  } catch (e) {
    const err = e as DbError;
    const code = (err.detail as any)?.code;
    if (err.status === 404 || code === 'PGRST202') {
      metadataMessage = 'Optional metadata function not installed. Indexes, table kinds and RLS policies are unavailable (see Security → Metadata helper).';
    } else if (err.status === 401 || err.status === 403 || code === '42501') {
      metadata = 'denied';
      metadataMessage = 'The metadata function exists but this role cannot execute it. Provide a user access token, or grant EXECUTE to this role.';
    } else metadataMessage = err.message;
  }

  if (!relations.length && openApiError) {
    throw new DbError(`${openApiError.message} The schema could not be read: PostgREST's OpenAPI endpoint was refused for this key and the optional metadata function is not available. Provide a user access token or install the metadata helper.`, openApiError.status);
  }
  return { relations, functions, metadata, metadataMessage, loadedAt: Date.now() };
}

export type FilterOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'like' | 'ilike' | 'is' | 'in';
export interface Filter { column: string; op: FilterOp; value: string }
export interface RowQuery {
  limit: number; offset: number;
  order?: { column: string; ascending: boolean } | null;
  filters: Filter[];
  search?: { text: string; columns: string[] };
}

const quote = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const enc = encodeURIComponent;

export function buildRowPath(table: string, q: RowQuery) {
  const p: string[] = ['select=*', `limit=${q.limit}`, `offset=${q.offset}`];
  if (q.order) p.push(`order=${enc(q.order.column)}.${q.order.ascending ? 'asc' : 'desc'}.nullslast`);
  for (const f of q.filters) {
    if (!f.column) continue;
    const v = f.op === 'in' ? `(${f.value.split(',').map((s) => quote(s.trim())).join(',')})` : f.op === 'is' ? f.value : f.value;
    p.push(`${enc(f.column)}=${f.op}.${enc(v)}`);
  }
  if (q.search?.text && q.search.columns.length) {
    const t = `*${q.search.text.replace(/[*]/g, '')}*`;
    p.push(`or=${enc(`(${q.search.columns.map((c) => `${c}.ilike.${quote(t)}`).join(',')})`)}`);
  }
  return `/rest/v1/${enc(table)}?${p.join('&')}`;
}

export async function fetchRows(c: DbCreds, table: string, q: RowQuery) {
  const res = await request<any[]>(c, 'GET', buildRowPath(table, q), { headers: { Prefer: 'count=exact' } });
  const range = res.headers.get('content-range');
  const total = range && range.includes('/') ? Number(range.split('/')[1]) : null;
  return { rows: Array.isArray(res.data) ? res.data : [], total: Number.isFinite(total) ? total : null };
}

function pkFilter(pk: string[], row: Record<string, unknown>) {
  if (!pk.length) throw new DbError('This relation has no known primary key, so a single row cannot be targeted safely. Install the metadata helper or edit via SQL.', 0);
  return pk.map((k) => {
    if (row[k] === undefined || row[k] === null) throw new DbError(`Primary key column "${k}" is empty on this row.`, 0);
    return `${enc(k)}=eq.${enc(String(row[k]))}`;
  }).join('&');
}

export function describeWrite(op: 'insert' | 'update' | 'delete', c: DbCreds, table: string, pk: string[], row?: Record<string, unknown>) {
  const base = `${c.url.replace(/\/$/, '')}/rest/v1/${enc(table)}`;
  if (op === 'insert') return { method: 'POST', url: base };
  return { method: op === 'update' ? 'PATCH' : 'DELETE', url: `${base}?${pkFilter(pk, row ?? {})}` };
}

const RLS_HINT = 'No rows were affected. Either the filter matched nothing or Row Level Security hid the row from this role — PostgREST reports RLS-filtered writes as success with zero rows.';

export async function insertRow(c: DbCreds, table: string, values: Record<string, unknown>) {
  const res = await request<any[]>(c, 'POST', `/rest/v1/${enc(table)}`, { body: values, headers: { Prefer: 'return=representation' } });
  return res.data?.[0] ?? null;
}
export async function updateRow(c: DbCreds, table: string, pk: string[], row: Record<string, unknown>, patch: Record<string, unknown>) {
  const res = await request<any[]>(c, 'PATCH', `/rest/v1/${enc(table)}?${pkFilter(pk, row)}`, { body: patch, headers: { Prefer: 'return=representation' } });
  if (!res.data?.length) throw new DbError(RLS_HINT, 200);
  return res.data[0];
}
export async function deleteRow(c: DbCreds, table: string, pk: string[], row: Record<string, unknown>) {
  const res = await request<any[]>(c, 'DELETE', `/rest/v1/${enc(table)}?${pkFilter(pk, row)}`, { headers: { Prefer: 'return=representation' } });
  if (!res.data?.length) throw new DbError(RLS_HINT, 200);
  return res.data[0];
}
export async function callFunction(c: DbCreds, name: string, args: Record<string, unknown>) {
  return request(c, 'POST', `/rest/v1/rpc/${enc(name)}`, { body: args });
}

export function credsHeadersFor(c: DbCreds | null, url: string): Record<string, string> {
  if (!c) return {};
  try { if (new URL(url).origin !== new URL(c.url).origin) return {}; } catch { return {}; }
  return authHeaders(c);
}

export const TEXT_FORMATS = new Set(['text', 'character varying', 'varchar', 'citext', 'character', 'name']);
