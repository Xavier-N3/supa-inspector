'use client';
import { useSyncExternalStore } from 'react';
import { loadCreds, loadSchema, saveCreds, validateCreds, type DbCreds, type SchemaModel } from '@/lib/client/postgrest';

interface DbState { creds: DbCreds | null; schema: SchemaModel | null; loading: boolean; error: string | null; selected: string | null }
let s: DbState = { creds: null, schema: null, loading: false, error: null, selected: null };
let restored = false;
const ls = new Set<() => void>();
const set = (p: Partial<DbState>) => { s = { ...s, ...p }; ls.forEach((l) => l()); };
const sub = (l: () => void) => { ls.add(l); return () => { ls.delete(l); }; };
const SERVER: DbState = { creds: null, schema: null, loading: false, error: null, selected: null };

export function useDb() {
  if (!restored && typeof window !== 'undefined') {
    restored = true;
    const c = loadCreds();
    if (c) queueMicrotask(() => connectDb(c));
  }
  return useSyncExternalStore(sub, () => s, () => SERVER);
}

export async function connectDb(c: DbCreds) {
  const err = validateCreds(c);
  if (err) { set({ error: err }); return false; }
  set({ loading: true, error: null, creds: c });
  try {
    const schema = await loadSchema(c);
    saveCreds(c);
    set({ schema, loading: false, selected: s.selected && schema.relations.some((r) => r.name === s.selected) ? s.selected : null });
    return true;
  } catch (e) {
    set({ loading: false, error: (e as Error).message, schema: null });
    return false;
  }
}

export function disconnectDb() { saveCreds(null); set({ creds: null, schema: null, error: null, selected: null }); }
export function selectRelation(name: string | null) { set({ selected: name }); }
export function reloadSchema() { if (s.creds) return connectDb(s.creds); }
