'use client';
import { useMemo, useState } from 'react';
import { describeCreds } from '@/lib/client/postgrest';
import { useStore } from '@/lib/client/store';
import { Banner, Icon } from '../ui';
import { connectDb, disconnectDb, reloadSchema, useDb } from './useDb';

export function DbConnect({ compact }: { compact?: boolean }) {
  const db = useDb();
  const entries = useStore((s) => s.entries);
  const detected = useMemo(() => {
    const urls = new Set<string>();
    for (const e of entries) if (e.supabase?.projectUrl && urls.size < 5) urls.add(e.supabase.projectUrl);
    return [...urls];
  }, [entries]);
  const [url, setUrl] = useState(db.creds?.url ?? '');
  const [key, setKey] = useState(db.creds?.key ?? '');
  const [token, setToken] = useState(db.creds?.accessToken ?? '');

  if (db.creds && db.schema && compact) {
    return (
      <div className="pane-head">
        <span className="dot connected" />
        <span className="mono ellipsis">{db.creds.url.replace(/^https?:\/\//, '')}</span>
        <span className="chip">as {describeCreds(db.creds)}</span>
        <span className="chip">RLS enforced</span>
        {db.schema.metadata === 'installed' ? <span className="chip ok">metadata</span> : <span className="chip" title={db.schema.metadataMessage}>no metadata</span>}
        <span className="grow" />
        <button className="btn ghost" onClick={() => reloadSchema()} disabled={db.loading}><Icon.refresh />Reload schema</button>
        <button className="btn ghost" onClick={disconnectDb}>Disconnect</button>
      </div>
    );
  }

  return (
    <div className="doc">
      <h1>Connect to a Supabase project</h1>
      <p>The database explorer calls your project&rsquo;s REST API directly from this browser tab using the credentials below. <strong>Row Level Security always applies</strong> — you see and change exactly what this role could from your app.</p>
      {db.error && <Banner kind="error">{db.error}</Banner>}
      <form className="stack" style={{ maxWidth: 560 }} onSubmit={(e) => { e.preventDefault(); connectDb({ url: url.trim().replace(/\/$/, ''), key: key.trim(), accessToken: token.trim() || undefined }); }}>
        <label className="field">Project URL
          <input className="input mono" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://abcdefghijklmnopqrst.supabase.co" list="detected-projects" required />
          <datalist id="detected-projects">{detected.map((d) => <option key={d} value={d} />)}</datalist>
        </label>
        {detected.length > 0 && !url && <div className="row" style={{ flexWrap: 'wrap' }}><span className="faint">Detected in traffic:</span>{detected.map((d) => <button type="button" key={d} className="btn ghost mono" onClick={() => setUrl(d)}>{d.replace(/^https?:\/\//, '')}</button>)}</div>}
        <label className="field">Anon / publishable key
          <input className="input mono" value={key} onChange={(e) => setKey(e.target.value)} placeholder="eyJhbGciOi… or sb_publishable_…" autoComplete="off" spellCheck={false} required />
        </label>
        <label className="field">User access token (optional)
          <input className="input mono" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Paste session.access_token to act as a signed-in user" autoComplete="off" spellCheck={false} />
        </label>
        <div className="row">
          <button className="btn primary" type="submit" disabled={db.loading}>{db.loading ? 'Connecting…' : 'Connect'}</button>
          <span className="faint">Stored in this tab&rsquo;s sessionStorage only. Never sent to the Supa Inspector server.</span>
        </div>
      </form>
      <h2>Why no service_role key?</h2>
      <p>Service-role and <code>sb_secret_</code> keys bypass RLS, so a browser tool that accepted them could read and change anything. They are rejected here. To test as a specific user, sign in to your app and copy its access token — in the browser console: <code>(await supabase.auth.getSession()).data.session.access_token</code>.</p>
    </div>
  );
}
