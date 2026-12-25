'use client';
import { useMemo, useState, type ReactNode } from 'react';
import { METADATA_SQL } from '@/lib/generated/metadata-sql.js';
import { copyText } from '@/lib/client/format';
import { callFunction, type Policy, type Relation } from '@/lib/client/postgrest';
import { toast } from '@/lib/client/store';
import { Splitter, usePaneWidth } from '../Splitter';
import { JsonView } from '../JsonView';
import { Banner, Empty, OpBadge } from '../ui';
import { DbConnect } from './DbConnect';
import { TableExplorer } from './TableExplorer';
import { selectRelation, useDb } from './useDb';

function Gate({ children }: { children: ReactNode }) {
  const db = useDb();
  if (!db.creds || !db.schema) return <div className="pane-body"><DbConnect /></div>;
  return <div className="pane" style={{ flex: 1 }}><DbConnect compact />{children}</div>;
}

function RelList({ items, selected, onSelect, empty }: { items: Relation[]; selected: string | null; onSelect: (n: string) => void; empty: string }) {
  const [q, setQ] = useState('');
  const list = items.filter((r) => r.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <div className="pane-head"><input className="input grow" placeholder="Filter" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter relations" /></div>
      <div className="pane-body" style={{ paddingTop: 4 }}>
        {!items.length && <div className="body-pad dim">{empty}</div>}
        <div className="side-title mono">public</div>
        {list.map((r) => (
          <button key={r.name} className="side-item mono" aria-current={selected === r.name} onClick={() => onSelect(r.name)}>
            <span className="ellipsis">{r.name}</span>
            {r.rlsEnabled === false && <span className="count" style={{ color: 'var(--bad)' }} title="RLS disabled">!</span>}
            <span className="count">{r.columns.length}</span>
          </button>
        ))}
      </div>
    </>
  );
}

export function RelationsView({ kind }: { kind: 'tables' | 'views' }) {
  const db = useDb();
  const [w, setW] = usePaneWidth('rels', 220, 150, 420);
  const items = (db.schema?.relations ?? []).filter((r) => (kind === 'tables' ? r.kind === 'table' || (r.kind === 'relation' && r.writable) : r.kind !== 'table'));
  const rel = items.find((r) => r.name === db.selected) ?? null;
  return (
    <Gate>
      <div className="main" style={{ flex: 1 }}>
        <div className="pane" style={{ width: w, flex: 'none', borderRight: '1px solid var(--line)' }}>
          <RelList items={items} selected={db.selected} onSelect={selectRelation}
            empty={kind === 'tables' ? 'No tables are exposed to this role.' : 'No views detected. Without the metadata helper, views are inferred from missing write endpoints.'} />
        </div>
        <Splitter width={w} onResize={setW} label="Resize relation list" />
        {rel ? <TableExplorer rel={rel} /> : <Empty title={`Select a ${kind === 'tables' ? 'table' : 'view'}`}>Rows load through PostgREST with your credentials, so RLS decides what you see.</Empty>}
      </div>
    </Gate>
  );
}

export function FunctionsView() {
  const db = useDb();
  const [sel, setSel] = useState<string | null>(null);
  const [args, setArgs] = useState('{}');
  const [result, setResult] = useState<{ status: number; data: unknown } | { error: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fn = db.schema?.functions.find((f) => f.name === sel);
  return (
    <Gate>
      <div className="main" style={{ flex: 1 }}>
        <div className="pane" style={{ width: 240, flex: 'none', borderRight: '1px solid var(--line)' }}>
          <div className="pane-body" style={{ paddingTop: 4 }}>
            {!db.schema?.functions.length && <div className="body-pad dim">No RPC functions are exposed to this role.</div>}
            {db.schema?.functions.map((f) => (
              <button key={f.name} className="side-item mono" aria-current={sel === f.name} onClick={() => {
                setSel(f.name); setResult(null);
                setArgs(JSON.stringify(Object.fromEntries(f.params.map((p) => [p.name, p.type.includes('int') || p.type === 'number' ? 0 : p.type === 'boolean' ? false : ''])), null, 2));
              }}><span className="ellipsis">{f.name}</span><span className="count">{f.params.length}</span></button>
            ))}
          </div>
        </div>
        {fn ? (
          <div className="pane grow">
            <div className="pane-head"><strong className="mono">rpc/{fn.name}</strong><OpBadge op="write" /><span className="faint">Functions can modify data depending on their definition.</span></div>
            <div className="pane-body editor">
              {fn.description && <p className="dim" style={{ margin: 0 }}>{fn.description}</p>}
              <table className="cols-table"><thead><tr><th>Parameter</th><th>Type</th><th>Required</th></tr></thead>
                <tbody>{fn.params.map((p) => <tr key={p.name}><td>{p.name}</td><td className="dim">{p.type}</td><td>{p.required ? 'yes' : 'no'}</td></tr>)}</tbody></table>
              <h4>Arguments (JSON)</h4>
              <textarea className="textarea" rows={8} value={args} onChange={(e) => setArgs(e.target.value)} spellCheck={false} />
              <div className="row">
                <button className="btn write" disabled={busy} onClick={async () => {
                  let parsed: Record<string, unknown>;
                  try { parsed = JSON.parse(args || '{}'); } catch { setResult({ error: 'Arguments must be valid JSON.' }); return; }
                  setBusy(true);
                  try { const r = await callFunction(db.creds!, fn.name, parsed); setResult({ status: r.status, data: r.data }); }
                  catch (e) { setResult({ error: (e as Error).message }); }
                  finally { setBusy(false); }
                }}>{busy ? 'Calling…' : 'Call function'}</button>
                <span className="faint mono">POST /rest/v1/rpc/{fn.name}</span>
              </div>
              {result && ('error' in result ? <Banner kind="error">{result.error}</Banner> : <div className="card" style={{ padding: 0 }}><div className="pane-head">HTTP {result.status}</div><JsonView text={JSON.stringify(result.data)} /></div>)}
            </div>
          </div>
        ) : <Empty title="Select a function">Calls run through PostgREST with your credentials and the function&rsquo;s own security settings.</Empty>}
      </div>
    </Gate>
  );
}

interface TreeNode { name: string; via?: string; children: TreeNode[]; cycle?: boolean }

function buildForest(rels: Relation[]): TreeNode[] {
  const names = new Set(rels.map((r) => r.name));
  const children = new Map<string, { child: string; via: string }[]>();
  const hasParent = new Set<string>();
  for (const r of rels) for (const fk of r.fks) {
    if (!names.has(fk.table) || fk.table === r.name) continue;
    if (!children.has(fk.table)) children.set(fk.table, []);
    children.get(fk.table)!.push({ child: r.name, via: `${fk.columns.join(', ')} → ${fk.table}.${fk.foreignColumns.join(', ')}` });
    hasParent.add(r.name);
  }
  const build = (name: string, via: string | undefined, seen: Set<string>): TreeNode => {
    if (seen.has(name)) return { name, via, children: [], cycle: true };
    const next = new Set(seen).add(name);
    return { name, via, children: (children.get(name) ?? []).sort((a, b) => a.child.localeCompare(b.child)).map((c) => build(c.child, c.via, next)) };
  };
  const roots = rels.filter((r) => !hasParent.has(r.name) && children.has(r.name)).map((r) => build(r.name, undefined, new Set()));
  const isolated = rels.filter((r) => !hasParent.has(r.name) && !children.has(r.name)).map((r) => ({ name: r.name, children: [] }));
  const covered = new Set<string>();
  const walk = (n: TreeNode) => { covered.add(n.name); n.children.forEach(walk); };
  roots.forEach(walk); isolated.forEach(walk);
  const leftovers = rels.filter((r) => !covered.has(r.name)).map((r) => build(r.name, undefined, new Set()));
  return [...roots, ...leftovers, ...isolated];
}

function Tree({ nodes, prefix, selected, onSelect }: { nodes: TreeNode[]; prefix: string; selected: string | null; onSelect: (n: string) => void }) {
  return (
    <>
      {nodes.map((n, i) => {
        const last = i === nodes.length - 1;
        const branch = prefix === '' ? '' : last ? '└── ' : '├── ';
        return (
          <div key={`${n.name}-${i}`}>
            <div className="tree-line">
              <span className="tree-guide">{prefix}{branch}</span>
              <button className="tree-name" aria-current={selected === n.name} onClick={() => onSelect(n.name)}>{n.name}</button>
              {n.cycle && <span className="tree-via">(cycle)</span>}
              {n.via && <span className="tree-via">{n.via}</span>}
            </div>
            {n.children.length > 0 && <Tree nodes={n.children} prefix={prefix === '' ? ' ' : prefix + (last ? '    ' : '│   ')} selected={selected} onSelect={onSelect} />}
          </div>
        );
      })}
    </>
  );
}

export function SchemaViewer() {
  const db = useDb();
  const [w, setW] = usePaneWidth('schema', 420, 260, 900);
  const rels = db.schema?.relations ?? [];
  const forest = useMemo(() => buildForest(rels), [rels]);
  const rel = rels.find((r) => r.name === db.selected);
  const linked = forest.filter((n) => n.children.length);
  const alone = forest.filter((n) => !n.children.length);
  return (
    <Gate>
      <div className="main" style={{ flex: 1 }}>
        <div className="pane" style={{ width: w, flex: 'none' }}>
          <div className="pane-head"><strong>Relationships</strong><span className="faint">foreign keys, parent → child</span></div>
          <div className="pane-body tree">
            <div className="tree-line faint">Database</div>
            <div className="tree-line faint">└── public</div>
            {linked.length === 0 && <div className="dim" style={{ fontFamily: 'var(--sans)', padding: '8px 0' }}>No foreign keys detected between exposed tables.</div>}
            <div style={{ paddingLeft: 32 }}>
              {linked.map((n) => <Tree key={n.name} nodes={[n]} prefix="" selected={db.selected} onSelect={selectRelation} />)}
              {alone.length > 0 && <div className="tree-line faint" style={{ marginTop: 8 }}>No relationships</div>}
              {alone.map((n) => <div key={n.name} className="tree-line"><button className="tree-name" aria-current={db.selected === n.name} onClick={() => selectRelation(n.name)}>{n.name}</button></div>)}
            </div>
          </div>
        </div>
        <Splitter width={w} onResize={setW} label="Resize schema tree" />
        <div className="pane grow">{rel ? <RelationDetail rel={rel} /> : <Empty title="Select a table">See its columns, types, keys and indexes.</Empty>}</div>
      </div>
    </Gate>
  );
}

function RelationDetail({ rel }: { rel: Relation }) {
  const db = useDb();
  const referencedBy = (db.schema?.relations ?? []).flatMap((r) => r.fks.filter((f) => f.table === rel.name).map((f) => ({ table: r.name, fk: f })));
  return (
    <>
      <div className="pane-head"><strong className="mono">{rel.schema}.{rel.name}</strong><span className="chip">{rel.kind.replace('_', ' ')}</span>
        {rel.rlsEnabled != null && <span className={`chip ${rel.rlsEnabled ? 'ok' : 'bad'}`}>RLS {rel.rlsEnabled ? 'enabled' : 'disabled'}</span>}</div>
      <div className="pane-body">
        {rel.comment && <p className="body-pad dim" style={{ margin: 0 }}>{rel.comment}</p>}
        <table className="cols-table">
          <thead><tr><th>Column</th><th>Type</th><th>Nullable</th><th>Default</th><th>Key</th></tr></thead>
          <tbody>{rel.columns.map((c) => (
            <tr key={c.name}>
              <td>{c.name}</td><td className="dim">{c.type}</td><td>{c.nullable ? 'yes' : <span className="dim">no</span>}</td>
              <td className="dim" style={{ maxWidth: 220, wordBreak: 'break-all' }}>{c.default ?? ''}</td>
              <td>{c.pk && <span className="pk-mark">PK</span>}{c.fk && <span className="fk-mark">FK → {c.fk.table}.{c.fk.column}</span>}</td>
            </tr>
          ))}</tbody>
        </table>
        <div className="section-title">Foreign keys</div>
        <div className="body-pad" style={{ paddingTop: 0 }}>
          {rel.fks.length ? rel.fks.map((f, i) => <div key={i} className="mono">({f.columns.join(', ')}) → {f.table}({f.foreignColumns.join(', ')})</div>) : <span className="faint">None</span>}
          {referencedBy.length > 0 && <div className="faint" style={{ marginTop: 6 }}>Referenced by: {referencedBy.map((r) => `${r.table}(${r.fk.columns.join(', ')})`).join(', ')}</div>}
        </div>
        <div className="section-title">Indexes</div>
        <div className="body-pad" style={{ paddingTop: 0 }}>
          {rel.indexes ? (rel.indexes.length ? rel.indexes.map((ix) => <pre key={ix.name} className="sql" style={{ marginBottom: 6 }}><Sql text={ix.definition} /></pre>) : <span className="faint">None</span>)
            : <span className="faint">Unavailable — PostgREST does not expose indexes. Install the metadata helper (Security page).</span>}
        </div>
      </div>
    </>
  );
}

const SQL_TOKENS = /('(?:[^']|'')*')|\b(select|from|where|and|or|not|in|exists|is|null|true|false|using|with|check|as|case|when|then|else|end|create|unique|index|on|btree|gin|gist|any|all|coalesce)\b|\b([a-z_][a-z0-9_]*)(?=\()/gi;
function Sql({ text }: { text: string }) {
  const out: ReactNode[] = []; let last = 0, i = 0, m: RegExpExecArray | null;
  SQL_TOKENS.lastIndex = 0;
  while ((m = SQL_TOKENS.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(<span key={i++} className={m[1] ? 'str' : m[2] ? 'kw' : 'fn'}>{m[0]}</span>);
    last = SQL_TOKENS.lastIndex;
  }
  out.push(text.slice(last));
  return <>{out}</>;
}

const COMMANDS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'ALL'] as const;

export function RlsViewer() {
  const db = useDb();
  const [q, setQ] = useState('');
  const rels = (db.schema?.relations ?? []).filter((r) => r.kind === 'table' && r.name.includes(q));
  if (db.schema && db.schema.metadata !== 'installed') {
    return <Gate><div className="pane-body"><div className="doc">
      <h1>RLS policies</h1>
      <Banner kind="warn">{db.schema.metadataMessage}</Banner>
      <p>Supabase&rsquo;s REST API does not expose policy definitions. To inspect them here, run the optional metadata helper in the project you are inspecting. It is read-only, runs as the caller (<code>SECURITY INVOKER</code>), returns catalog metadata only, and is executable by signed-in users only.</p>
      <MetadataSql />
    </div></div></Gate>;
  }
  return (
    <Gate>
      <div className="pane-head"><input className="input" style={{ width: 240 }} placeholder="Filter tables" value={q} onChange={(e) => setQ(e.target.value)} /><span className="faint">Read-only view. Change policies with SQL migrations.</span></div>
      <div className="pane-body">
        {rels.map((r) => {
          const byCmd = new Map<string, Policy[]>();
          for (const p of r.policies ?? []) { const k = p.command.toUpperCase(); byCmd.set(k, [...(byCmd.get(k) ?? []), p]); }
          return (
            <details key={r.name} className="section" open={!!r.policies?.length || r.rlsEnabled === false}>
              <summary>
                <span className="mono">{r.name}</span>
                {r.rlsEnabled == null
                  ? <span className="chip" title="Not returned by the metadata function (this role may lack SELECT on the table)">RLS unknown</span>
                  : <span className={`chip ${r.rlsEnabled ? 'ok' : 'bad'}`}>RLS {r.rlsEnabled ? 'enabled' : 'disabled'}</span>}
                <span className="faint" style={{ fontWeight: 400 }}>{r.policies?.length ?? 0} policies</span>
              </summary>
              {r.rlsEnabled === false && <Banner kind="error">RLS is disabled. Every role with table privileges (including <code>anon</code>) can read and write all rows allowed by GRANTs.</Banner>}
              {r.rlsEnabled && !r.policies?.length && <Banner kind="warn">RLS is enabled with no policies, so every API request is denied (except service_role).</Banner>}
              {COMMANDS.filter((c) => byCmd.has(c)).map((cmd) => byCmd.get(cmd)!.map((p) => (
                <div key={p.name} className="policy">
                  <div className="policy-head">
                    <span className={`op ${cmd === 'SELECT' ? 'read' : cmd === 'DELETE' ? 'delete' : 'write'}`}>{cmd}</span>
                    <span className="mono">{p.name}</span>
                    <span className="chip">{p.permissive.toLowerCase()}</span>
                    <span className="faint mono">to {(p.roles ?? []).join(', ')}</span>
                  </div>
                  <div className="policy-body">
                    {p.using && <><span className="faint">USING</span><pre className="sql"><Sql text={p.using} /></pre></>}
                    {p.with_check && <><span className="faint">WITH CHECK</span><pre className="sql"><Sql text={p.with_check} /></pre></>}
                  </div>
                </div>
              )))}
            </details>
          );
        })}
      </div>
    </Gate>
  );
}

export function MetadataSql() {
  return (
    <div className="card">
      <div className="card-head"><h3>supabase/target-project/optional_metadata.sql</h3><span className="grow" />
        <button className="btn" onClick={async () => toast((await copyText(METADATA_SQL)) ? 'SQL copied — run it in the SQL editor of the inspected project' : 'Clipboard unavailable', 'ok')}>Copy SQL</button></div>
      <p style={{ margin: 0 }}>Remove it any time with <code>drop function public.supa_inspector_metadata(text[]);</code></p>
    </div>
  );
}
