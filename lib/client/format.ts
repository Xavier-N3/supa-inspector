import type { CapturedEntry, RequestDraft } from '@/lib/types';

export function fmtBytes(n: number) {
  if (!n) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

export function fmtMs(ms: number | null | undefined) {
  if (ms == null) return '—';
  if (ms < 1) return '<1 ms';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function fmtTime(ts: number) {
  const d = new Date(ts);
  return d.toLocaleTimeString(undefined, { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0');
}

export function pathOf(url: string) {
  try { const u = new URL(url); return u.pathname + u.search; } catch { return url; }
}
export function hostOf(url: string) {
  try { return new URL(url).host; } catch { return ''; }
}

export function statusClass(status: number, error?: string | null) {
  if (error || status === 0) return 'err';
  if (status >= 500) return 's5';
  if (status >= 400) return 's4';
  if (status >= 300) return 's3';
  if (status === 101) return 'ws';
  return 's2';
}

function placeholderFor(key: string, value: string) {
  const k = key.toLowerCase();
  if (!value.includes('[REDACTED')) return value;
  if (k === 'apikey') return '$SUPABASE_ANON_KEY';
  if (k === 'authorization') return /role=anon/.test(value) ? 'Bearer $SUPABASE_ANON_KEY' : 'Bearer $SUPABASE_ACCESS_TOKEN';
  return `$${k.replace(/[^a-z0-9]/gi, '_').toUpperCase()}`;
}

export function draftFromEntry(e: CapturedEntry): RequestDraft {
  const skip = new Set(['content-length', 'host', 'cookie', 'origin', 'referer', 'user-agent', 'accept-encoding', 'connection']);
  return {
    method: e.method,
    url: e.url,
    headers: Object.entries(e.requestHeaders || {})
      .filter(([k]) => !skip.has(k) && !k.startsWith('sec-'))
      .map(([key, value]) => ({ key, value, enabled: true })),
    body: prettyMaybe(e.requestBody ?? ''),
  };
}

export function prettyMaybe(s: string) {
  const t = s.trim();
  if (!t || (t[0] !== '{' && t[0] !== '[')) return s;
  try { return JSON.stringify(JSON.parse(t), null, 2); } catch { return s; }
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const shdq = (s: string) => `"${s.replace(/(["\\`])/g, '\\$1')}"`;

export function toCurl(d: RequestDraft) {
  const lines = [`curl -X ${d.method} ${shq(d.url.replace(/\[REDACTED[^\]]*\]/g, '$REDACTED'))}`];
  for (const h of d.headers) {
    if (!h.enabled || !h.key) continue;
    const v = placeholderFor(h.key, h.value);
    lines.push(`  -H ${v.includes('$') ? shdq(`${h.key}: ${v}`) : shq(`${h.key}: ${v}`)}`);
  }
  if (d.body && !['GET', 'HEAD'].includes(d.method)) lines.push(`  --data-raw ${shq(compactMaybe(d.body))}`);
  return lines.join(' \\\n');
}

export function toFetch(d: RequestDraft) {
  const needs = new Set<string>();
  const headers: string[] = [];
  for (const h of d.headers) {
    if (!h.enabled || !h.key) continue;
    const v = placeholderFor(h.key, h.value);
    const m = v.match(/\$([A-Z_]+)/);
    if (m) { needs.add(m[1]); headers.push(`    ${JSON.stringify(h.key)}: \`${v.replace(/\$([A-Z_]+)/g, '${$1}')}\`,`); }
    else headers.push(`    ${JSON.stringify(h.key)}: ${JSON.stringify(v)},`);
  }
  const decl = [...needs].map((n) => `const ${n} = process.env.${n}; // never hard-code keys`).join('\n');
  const body = d.body && !['GET', 'HEAD'].includes(d.method)
    ? `\n  body: JSON.stringify(${isJson(d.body) ? d.body.trim().replace(/\n/g, '\n  ') : JSON.stringify(d.body)}),` : '';
  return `${decl ? decl + '\n\n' : ''}const res = await fetch(${JSON.stringify(d.url)}, {
  method: ${JSON.stringify(d.method)},
  headers: {
${headers.join('\n')}
  },${body}
});
const data = await res.json();`;
}

function isJson(s: string) { try { JSON.parse(s); return true; } catch { return false; } }
function compactMaybe(s: string) { try { return JSON.stringify(JSON.parse(s)); } catch { return s; } }

export function toHar(entries: CapturedEntry[]) {
  const kv = (o: Record<string, string>) => Object.entries(o || {}).map(([name, value]) => ({ name, value }));
  return {
    log: {
      version: '1.2',
      creator: { name: 'Supa Inspector', version: '0.2.0', comment: 'Credentials redacted at capture time.' },
      entries: entries.map((e) => {
        let query: { name: string; value: string }[] = [];
        try { query = [...new URL(e.url).searchParams].map(([name, value]) => ({ name, value })); } catch { }
        return {
          startedDateTime: new Date(e.ts).toISOString(),
          time: e.durationMs,
          request: {
            method: e.method, url: e.url, httpVersion: 'HTTP/1.1', headers: kv(e.requestHeaders), queryString: query, cookies: [],
            headersSize: -1, bodySize: e.requestSize || -1,
            ...(e.requestBody ? { postData: { mimeType: e.requestHeaders['content-type'] || 'application/json', text: e.requestBody } } : {}),
          },
          response: {
            status: e.status, statusText: e.statusText || '', httpVersion: 'HTTP/1.1', headers: kv(e.responseHeaders), cookies: [],
            content: { size: e.responseSize, mimeType: e.responseHeaders['content-type'] || '', text: e.responseBody ?? '' },
            redirectURL: '', headersSize: -1, bodySize: e.responseSize || -1,
          },
          cache: {},
          timings: { send: 0, wait: e.timing?.ttfb ?? e.durationMs, receive: e.timing?.ttfb != null && e.timing.end != null ? e.timing.end - e.timing.ttfb : 0 },
          comment: e.flags?.join(','),
        };
      }),
    },
  };
}

export function download(filename: string, data: unknown) {
  const blob = new Blob([typeof data === 'string' ? data : JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
