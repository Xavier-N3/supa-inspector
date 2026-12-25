'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { copyText } from '@/lib/client/format';
import {
  deleteRow, describeWrite, fetchRows, insertRow, TEXT_FORMATS, updateRow,
  type Column, type Filter, type FilterOp, type Relation,
} from '@/lib/client/postgrest';
import { toast } from '@/lib/client/store';
import { JsonView } from '../JsonView';
import { Banner, Empty, Icon, Modal, OpBadge } from '../ui';
import { useDb } from './useDb';

type Row = Record<string, unknown>;
const OPS: FilterOp[] = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'is', 'in'];
const PAGE_SIZES = [25, 50, 100, 250];

function cellText(v: unknown) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export function TableExplorer({ rel }: { rel: Relation }) {
  const { creds } = useDb();
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [order, setOrder] = useState<{ column: string; ascending: boolean } | null>(null);
  const [filters, setFilters] = useState<Filter[]>([]);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [colsMenu, setColsMenu] = useState(false);
  const [viewing, setViewing] = useState<{ title: string; value: unknown } | null>(null);
  const [editing, setEditing] = useState<{ mode: 'insert' | 'update'; row?: Row } | null>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);

  useEffect(() => { const t = setTimeout(() => setDebounced(search), 300); return () => clearTimeout(t); }, [search]);
  useEffect(() => { setPage(0); setOrder(null); setFilters([]); setSearch(''); setHidden(new Set()); }, [rel.name]);

  const textCols = useMemo(() => rel.columns.filter((c) => TEXT_FORMATS.has((c.format || c.type).toLowerCase())).map((c) => c.name), [rel]);
  const visible = rel.columns.filter((c) => !hidden.has(c.name));
  const activeFilters = filters.filter((f) => f.column && f.value !== '');

  const load = useCallback(async () => {
    if (!creds) return;
    setLoading(true); setError(null);
    try {
      const r = await fetchRows(creds, rel.name, {
        limit: pageSize, offset: page * pageSize, order, filters: activeFilters,
        search: debounced ? { text: debounced, columns: textCols } : undefined,
      });
      setRows(r.rows); setTotal(r.total);
    } catch (e) { setError((e as Error).message); setRows([]); }
    finally { setLoading(false); }
  }, [creds, rel.name, pageSize, page, order, JSON.stringify(activeFilters), debounced, textCols]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { load(); }, [load]);

  const canWrite = rel.writable;
  const canTarget = rel.pk.length > 0;
  const pages = total != null ? Math.max(1, Math.ceil(total / pageSize)) : null;

  return (
    <div className="pane" style={{ flex: 1 }}>
      <div className="pane-head" style={{ gap: 6 }}>
        <strong className="mono">{rel.name}</strong>
        <span className="chip">{rel.kind.replace('_', ' ')}</span>
        {rel.rlsEnabled === false && <span className="chip bad" title="Anyone with the anon key can access rows allowed by GRANTs">RLS disabled</span>}
        {rel.rlsEnabled === true && <span className="chip ok">RLS enabled</span>}
        <OpBadge op="read" />
        <div className="search"><Icon.search /><input className="input" style={{ width: 200 }} placeholder={textCols.length ? `Search ${textCols.length} text columns` : 'No text columns to search'} disabled={!textCols.length} value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} /></div>
        <button className="btn" onClick={() => setFilters([...filters, { column: rel.columns[0]?.name ?? '', op: 'eq', value: '' }])}>Filter{activeFilters.length ? ` (${activeFilters.length})` : ''}</button>
        <div style={{ position: 'relative' }}>
          <button className="btn" onClick={() => setColsMenu(!colsMenu)} aria-expanded={colsMenu}>Columns {hidden.size ? `(${rel.columns.length - hidden.size}/${rel.columns.length})` : ''}</button>
          {colsMenu && (
            <div className="popover" style={{ top: 28, left: 0, minWidth: 200, maxHeight: 320, overflow: 'auto' }} onMouseLeave={() => setColsMenu(false)}>
              {rel.columns.map((c) => (
                <label key={c.name} className="menu-item mono">
                  <input type="checkbox" checked={!hidden.has(c.name)} onChange={() => { const n = new Set(hidden); n.has(c.name) ? n.delete(c.name) : n.add(c.name); setHidden(n); }} />{c.name}
                </label>
              ))}
            </div>
          )}
        </div>
        <button className="btn ghost icon" onClick={load} title="Refresh rows" disabled={loading}><Icon.refresh /></button>
        <span className="grow" />
        {canWrite && <button className="btn write" onClick={() => setEditing({ mode: 'insert' })}><Icon.plus />Insert row</button>}
      </div>

      {filters.length > 0 && (
        <div className="stack" style={{ padding: '6px 8px', borderBottom: '1px solid var(--line)', background: 'var(--panel)', gap: 4 }}>
          {filters.map((f, i) => (
            <div key={i} className="filter-row">
              <select className="select mono" value={f.column} onChange={(e) => setFilters(filters.map((x, j) => j === i ? { ...x, column: e.target.value } : x))}>
                {rel.columns.map((c) => <option key={c.name}>{c.name}</option>)}
              </select>
              <select className="select mono" value={f.op} onChange={(e) => setFilters(filters.map((x, j) => j === i ? { ...x, op: e.target.value as FilterOp } : x))}>
                {OPS.map((o) => <option key={o}>{o}</option>)}
              </select>
              <input className="input mono" style={{ width: 240 }} value={f.value} placeholder={f.op === 'in' ? 'a,b,c' : f.op === 'is' ? 'null | true | false' : f.op.includes('like') ? '%text%' : 'value'}
                onChange={(e) => { setFilters(filters.map((x, j) => j === i ? { ...x, value: e.target.value } : x)); setPage(0); }} />
              <button className="btn ghost icon" onClick={() => setFilters(filters.filter((_, j) => j !== i))} aria-label="Remove filter"><Icon.close /></button>
            </div>
          ))}
        </div>
      )}

      {!canWrite && <Banner>This relation is read-only through the API (a view, or no insert/update/delete privileges).</Banner>}
      {canWrite && !canTarget && <Banner kind="warn">No primary key is known for this table, so rows cannot be edited or deleted individually. Install the metadata helper (Security page) if the table does have one.</Banner>}
      {error && <Banner kind="error">{error}</Banner>}

      <div className="grid-wrap">
        {!error && !loading && rows.length === 0 ? (
          <Empty title="No rows">{activeFilters.length || debounced ? 'Nothing matches the current filters.' : 'The table is empty, or RLS hides every row from this role.'}</Empty>
        ) : (
          <table className="grid" aria-busy={loading}>
            <thead>
              <tr>
                <th className="rowh">#</th>
                {visible.map((c) => (
                  <th key={c.name} onClick={() => setOrder((o) => o?.column === c.name ? (o.ascending ? { column: c.name, ascending: false } : null) : { column: c.name, ascending: true })} title={`${c.type}${c.nullable ? '' : ' NOT NULL'}${c.default ? ` DEFAULT ${c.default}` : ''}`}>
                    {c.pk && <span className="pk-mark" title="Primary key">⚿</span>}
                    {c.fk && <span className="fk-mark" title={`→ ${c.fk.table}.${c.fk.column}`}>↗</span>}
                    {c.name}<span className="type">{c.format || c.type}</span>
                    {order?.column === c.name ? (order.ascending ? ' ↑' : ' ↓') : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="rowh">
                    <div className="row-actions">
                      <button className="btn ghost icon" title="View row JSON" onClick={() => setViewing({ title: `${rel.name} row`, value: r })}>{'{}'}</button>
                      <button className="btn ghost icon" title="Copy row as JSON" onClick={async () => toast((await copyText(JSON.stringify(r, null, 2))) ? 'Row copied' : 'Clipboard unavailable', 'ok')}><Icon.copy /></button>
                      {canWrite && canTarget && <button className="btn ghost icon" title="Edit row (WRITE)" onClick={() => setEditing({ mode: 'update', row: r })}><Icon.edit /></button>}
                      {canWrite && canTarget && <button className="btn ghost icon" title="Delete row (DELETE)" style={{ color: 'var(--bad)' }} onClick={() => setDeleting(r)}><Icon.trash /></button>}
                    </div>
                  </td>
                  {visible.map((c) => {
                    const v = r[c.name];
                    const isObj = v !== null && typeof v === 'object';
                    return (
                      <td key={c.name} className={v === null || v === undefined ? 'null' : isObj ? 'obj' : undefined}
                        onClick={isObj ? () => setViewing({ title: `${rel.name}.${c.name}`, value: v }) : undefined} title={isObj ? 'Open JSON viewer' : cellText(v)}>
                        {cellText(v)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="pane-head" style={{ borderTop: '1px solid var(--line)', borderBottom: 0 }}>
        <span className="dim">{loading ? 'Loading…' : total != null ? `${total.toLocaleString()} rows` : `${rows.length} rows`}</span>
        <span className="grow" />
        <select className="select" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(0); }} aria-label="Rows per page">
          {PAGE_SIZES.map((n) => <option key={n} value={n}>{n} / page</option>)}
        </select>
        <button className="btn" disabled={page === 0 || loading} onClick={() => setPage(page - 1)}>Previous</button>
        <span className="dim mono">{page + 1}{pages ? ` / ${pages}` : ''}</span>
        <button className="btn" disabled={loading || (pages != null ? page + 1 >= pages : rows.length < pageSize)} onClick={() => setPage(page + 1)}>Next</button>
      </div>

      {viewing && <Modal title={viewing.title} onClose={() => setViewing(null)} wide><JsonView text={JSON.stringify(viewing.value)} /></Modal>}
      {editing && creds && <RowEditor rel={rel} mode={editing.mode} row={editing.row} onClose={() => setEditing(null)} onDone={() => { setEditing(null); load(); }} />}
      {deleting && creds && <DeleteConfirm rel={rel} row={deleting} onClose={() => setDeleting(null)} onDone={() => { setDeleting(null); load(); }} />}
    </div>
  );
}

function isJsonType(c: Column) { return /json/.test(c.type) || /\[\]$/.test(c.type) || c.type === 'ARRAY'; }

function RowEditor({ rel, mode, row, onClose, onDone }: { rel: Relation; mode: 'insert' | 'update'; row?: Row; onClose: () => void; onDone: () => void }) {
  const { creds } = useDb();
  const editable = rel.columns.filter((c) => !(mode === 'update' && c.pk));
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(editable.map((c) => {
    const v = row?.[c.name];
    return [c.name, v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v, null, 2) : String(v)];
  })));
  const [nulls, setNulls] = useState<Set<string>>(() => new Set(mode === 'update' ? editable.filter((c) => row?.[c.name] === null).map((c) => c.name) : []));
  const [useDefault, setUseDefault] = useState<Set<string>>(() => new Set(mode === 'insert' ? editable.filter((c) => c.default != null || c.nullable).map((c) => c.name) : []));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = describeWrite(mode, creds!, rel.name, rel.pk, row);

  function payload(): Row {
    const out: Row = {};
    for (const c of editable) {
      if (mode === 'insert' && useDefault.has(c.name)) continue;
      if (nulls.has(c.name)) { out[c.name] = null; continue; }
      const raw = vals[c.name];
      if (mode === 'update' && raw === (row?.[c.name] === null || row?.[c.name] === undefined ? '' : typeof row?.[c.name] === 'object' ? JSON.stringify(row?.[c.name], null, 2) : String(row?.[c.name]))) continue;
      if (isJsonType(c)) { try { out[c.name] = JSON.parse(raw); } catch { throw new Error(`${c.name}: invalid JSON`); } }
      else if (/^(integer|bigint|smallint|numeric|real|double precision)$/.test(c.type) && raw !== '') out[c.name] = Number(raw);
      else if (c.type === 'boolean') out[c.name] = raw === 'true';
      else out[c.name] = raw;
    }
    return out;
  }

  let preview = '';
  try { preview = JSON.stringify(payload(), null, 2); } catch (e) { preview = (e as Error).message; }

  async function submit() {
    setBusy(true); setError(null);
    try {
      const p = payload();
      if (mode === 'update' && !Object.keys(p).length) { setError('Nothing changed.'); setBusy(false); return; }
      if (mode === 'insert') await insertRow(creds!, rel.name, p); else await updateRow(creds!, rel.name, rel.pk, row!, p);
      toast(mode === 'insert' ? 'Row inserted' : 'Row updated', 'ok');
      onDone();
    } catch (e) { setError((e as Error).message); setBusy(false); }
  }

  return (
    <Modal wide title={<span className="row"><OpBadge op="write" />{mode === 'insert' ? `Insert into ${rel.name}` : `Update ${rel.name}`}</span>} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn write" onClick={submit} disabled={busy}>{busy ? 'Saving…' : mode === 'insert' ? 'Insert row' : 'Save changes'}</button></>}>
      <div className="mono dim" style={{ wordBreak: 'break-all' }}>{target.method} {target.url}</div>
      {error && <Banner kind="error">{error}</Banner>}
      {editable.map((c) => (
        <label key={c.name} className="field">
          <span className="row">
            <span className="mono" style={{ color: 'var(--text)' }}>{c.name}</span><span className="faint mono">{c.type}{c.nullable ? '' : ' not null'}</span>
            <span className="grow" />
            {mode === 'insert' && (c.default != null || c.nullable) && <span className="check"><input type="checkbox" checked={useDefault.has(c.name)} onChange={() => { const n = new Set(useDefault); n.has(c.name) ? n.delete(c.name) : n.add(c.name); setUseDefault(n); }} />{c.default != null ? `default (${c.default.slice(0, 30)})` : 'omit'}</span>}
            {c.nullable && !(mode === 'insert' && useDefault.has(c.name)) && <span className="check"><input type="checkbox" checked={nulls.has(c.name)} onChange={() => { const n = new Set(nulls); n.has(c.name) ? n.delete(c.name) : n.add(c.name); setNulls(n); }} />NULL</span>}
          </span>
          {isJsonType(c)
            ? <textarea className="textarea" rows={4} value={vals[c.name]} disabled={nulls.has(c.name) || (mode === 'insert' && useDefault.has(c.name))} onChange={(e) => setVals({ ...vals, [c.name]: e.target.value })} />
            : <input className="input mono" value={vals[c.name]} disabled={nulls.has(c.name) || (mode === 'insert' && useDefault.has(c.name))} onChange={(e) => setVals({ ...vals, [c.name]: e.target.value })} />}
        </label>
      ))}
      <details><summary className="dim">Request body preview</summary><pre className="raw">{preview}</pre></details>
    </Modal>
  );
}

function DeleteConfirm({ rel, row, onClose, onDone }: { rel: Relation; row: Row; onClose: () => void; onDone: () => void }) {
  const { creds } = useDb();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const plan = useMemo(() => {
    try { return { target: describeWrite('delete', creds!, rel.name, rel.pk, row), err: null as string | null }; }
    catch (e) { return { target: { method: 'DELETE', url: '' }, err: (e as Error).message }; }
  }, [creds, rel, row]);
  const target = plan.target;
  return (
    <Modal title={<span className="row"><OpBadge op="delete" />Delete row from {rel.name}</span>} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn danger solid" disabled={busy || !target.url} onClick={async () => {
          setBusy(true); setError(null);
          try { await deleteRow(creds!, rel.name, rel.pk, row); toast('Row deleted', 'ok'); onDone(); }
          catch (e) { setError((e as Error).message); setBusy(false); }
        }}>{busy ? 'Deleting…' : 'Delete row'}</button></>}>
      <p style={{ margin: 0 }}>This permanently deletes one row, subject to the table&rsquo;s RLS policies. It cannot be undone from here.</p>
      <div className="mono dim" style={{ wordBreak: 'break-all' }}>{target.method} {target.url}</div>
      {(error || plan.err) && <Banner kind="error">{error || plan.err}</Banner>}
      <JsonView text={JSON.stringify(Object.fromEntries(rel.pk.map((k) => [k, row[k]])))} />
    </Modal>
  );
}
