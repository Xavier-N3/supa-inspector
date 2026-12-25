'use client';
import { useState } from 'react';
import { cloudConfigured, inspectorSupabase } from '@/lib/client/supabase';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const sb = inspectorSupabase();

  async function run(kind: 'signin' | 'signup' | 'magic') {
    if (!sb) return;
    setBusy(true); setMsg(null);
    const redirect = `${location.origin}/`;
    const { error } = kind === 'signin' ? await sb.auth.signInWithPassword({ email, password })
      : kind === 'signup' ? await sb.auth.signUp({ email, password, options: { emailRedirectTo: redirect } })
      : await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirect } });
    setBusy(false);
    if (error) return setMsg({ kind: 'error', text: error.message });
    if (kind === 'signin') location.href = '/';
    else setMsg({ kind: 'ok', text: kind === 'magic' ? 'Check your email for a sign-in link.' : 'Account created. Confirm your email if your project requires it, then sign in.' });
  }

  return (
    <div className="login">
      <form className="login-box" onSubmit={(e) => { e.preventDefault(); run('signin'); }}>
        <div className="row" style={{ fontWeight: 600, fontSize: 15 }}>
          <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden><path d="M9 1 3 9h4.5L7 15l6-8H8.5z" fill="#3ecf8e" /></svg>Supa Inspector
        </div>
        {!cloudConfigured() ? (
          <div className="banner warn">Cloud mode isn&rsquo;t configured on this deployment, so there is nothing to sign in to. The extension and local bridge work without an account. <a href="/">Open the dashboard</a></div>
        ) : (
          <>
            <p className="dim" style={{ margin: 0 }}>Sign in to store redacted capture history in your inspector project. Extension and local modes don&rsquo;t need an account.</p>
            {msg && <div className={`banner ${msg.kind}`} style={{ margin: 0 }}>{msg.text}</div>}
            <input className="input" type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
            <input className="input" type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
            <button className="btn primary" type="submit" disabled={busy || !password}>Sign in</button>
            <div className="row">
              <button className="btn grow" type="button" disabled={busy || !email} onClick={() => run('magic')}>Email me a link</button>
              <button className="btn grow" type="button" disabled={busy || !email || password.length < 8} onClick={() => run('signup')}>Create account</button>
            </div>
            <a href="/" className="dim">Back to dashboard</a>
          </>
        )}
      </form>
    </div>
  );
}
