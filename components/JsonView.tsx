'use client';
import { memo, useMemo, useState, type ReactElement } from 'react';

const TREE_NODE_LIMIT = 3000;
const HARD_LIMIT = 400_000;

type J = unknown;

function countNodes(v: J, cap: number): number {
  let n = 0;
  const stack: J[] = [v];
  while (stack.length && n < cap) {
    const x = stack.pop();
    n++;
    if (x && typeof x === 'object') for (const c of Object.values(x as object)) stack.push(c);
  }
  return n;
}

function Scalar({ v }: { v: J }) {
  if (v === null) return <span className="z">null</span>;
  if (typeof v === 'string') return <span className={v.includes('[REDACTED') ? 'r' : 's'}>{JSON.stringify(v)}</span>;
  if (typeof v === 'number') return <span className="n">{String(v)}</span>;
  if (typeof v === 'boolean') return <span className="b">{String(v)}</span>;
  return <span>{String(v)}</span>;
}

const Node = memo(function Node({ name, v, depth, open: initOpen, last }: { name?: string; v: J; depth: number; open: boolean; last: boolean }) {
  const [open, setOpen] = useState(initOpen);
  const comma = last ? '' : <span className="p">,</span>;
  const key = name !== undefined ? <><span className="k">{JSON.stringify(name)}</span><span className="p">: </span></> : null;
  if (!v || typeof v !== 'object') return <div className="jt-node">{key}<Scalar v={v} />{comma}</div>;
  const isArr = Array.isArray(v);
  const entries = isArr ? (v as J[]).map((x, i) => [String(i), x] as const) : Object.entries(v as Record<string, J>);
  const [o, c] = isArr ? ['[', ']'] : ['{', '}'];
  if (!entries.length) return <div className="jt-node">{key}<span className="p">{o}{c}</span>{comma}</div>;
  return (
    <div className="jt-node">
      <button className="jt-toggle" onClick={() => setOpen(!open)} aria-label={open ? 'Collapse' : 'Expand'}>{open ? '▾' : '▸'}</button>
      {key}<span className="p">{o}</span>
      {open ? (
        <>
          {entries.map(([k, x], i) => <Node key={k} name={isArr ? undefined : k} v={x} depth={depth + 1} open={depth < 1} last={i === entries.length - 1} />)}
          <span className="p">{c}</span>{comma}
        </>
      ) : (
        <><span className="jt-summary" onClick={() => setOpen(true)}> {isArr ? `${entries.length} items` : `${entries.length} keys`} </span><span className="p">{c}</span>{comma}</>
      )}
    </div>
  );
});

function highlight(text: string) {
  const out: (string | ReactElement)[] = [];
  const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false)\b|\bnull\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const cls = m[1] ? (m[2] ? 'k' : m[1].includes('[REDACTED') ? 'r' : 's') : m[3] ? 'b' : m[0] === 'null' ? 'z' : 'n';
    out.push(<span key={i++} className={cls}>{m[1] ?? m[0]}</span>);
    if (m[2]) out.push(m[2]);
    last = re.lastIndex;
  }
  out.push(text.slice(last));
  return out;
}

export function JsonView({ text, note }: { text: string | null | undefined; note?: string | null }) {
  const [force, setForce] = useState(false);
  const parsed = useMemo(() => {
    if (text == null || text === '') return { kind: 'empty' as const };
    if (text.length > HARD_LIMIT && !force) return { kind: 'huge' as const };
    const t = text.trim();
    if (t[0] !== '{' && t[0] !== '[' && t[0] !== '"') return { kind: 'text' as const };
    try {
      const v = JSON.parse(t);
      const nodes = countNodes(v, TREE_NODE_LIMIT + 1);
      return nodes > TREE_NODE_LIMIT ? { kind: 'flat' as const, pretty: JSON.stringify(v, null, 2) } : { kind: 'tree' as const, v };
    } catch { return { kind: 'text' as const, invalid: true }; }
  }, [text, force]);

  if (parsed.kind === 'empty') return <div className="body-pad dim">{note || 'No body.'}</div>;
  if (parsed.kind === 'huge') return (
    <div className="body-pad stack">
      <span className="dim">Body is {(text!.length / 1024).toFixed(0)} KB. Formatting is skipped to keep the UI responsive.</span>
      <div className="row"><button className="btn" onClick={() => setForce(true)}>Format anyway</button></div>
      <pre className="raw">{text!.slice(0, 20000)}{'\n…'}</pre>
    </div>
  );
  if (parsed.kind === 'text') return (
    <>
      {'invalid' in parsed && parsed.invalid && <div className="banner warn">Body looks like JSON but does not parse. It may be truncated or malformed; showing raw text.</div>}
      <pre className="raw">{text}</pre>
    </>
  );
  if (parsed.kind === 'flat') return <div className="json">{highlight(parsed.pretty)}</div>;
  return <div className="json" style={{ whiteSpace: 'normal', paddingLeft: 26 }}><Node v={parsed.v} depth={0} open last /></div>;
}
