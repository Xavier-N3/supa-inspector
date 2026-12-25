# Supa Inspector

A developer tool for seeing exactly how your web app talks to Supabase. Think of the Network tab in Chrome DevTools, specialized for Supabase: REST, RPC, Auth, Storage, Realtime and Edge Functions traffic, with a database explorer, schema and RLS viewer, and request replay.

> Supa Inspector is for applications you own or are authorized to test. It observes what your own browser already sends, redacts credentials before anything leaves the page, and never bypasses authentication or Row Level Security.

---

## Quick start (2 minutes, no account, nothing leaves your machine)

Requires Node 20+ and Chrome/Edge/Brave.

```bash
npm install
npm run local        # dashboard on http://localhost:3000 + local bridge on 127.0.0.1:8787
```

Then either:

**A. Chrome extension (recommended)**

1. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, choose the `extension/` folder.
2. Open http://localhost:3000, click the extension icon, click **Connect this dashboard**.
3. Go to your app's tab, open the popup, turn **Capture** on, and reload the app.

**B. Bookmarklet (no install)**

1. In the dashboard, click **Local** in the top bar, then open **Connection → Local bridge**.
2. Paste the URL and token printed by `npm run local`, click **Save**.
3. Drag the green **Supa Inspector (local)** button to your bookmarks bar and click it on your app's page.

Supabase requests appear in the dashboard as they happen.

---

## 1. What Supa Inspector is

- **Request inspector.** Every Supabase call your app makes, with method, status, timing, headers, query parameters (PostgREST filters decoded into plain language), formatted JSON bodies, and raw view. It also flags when a `service_role` key is used in the browser.
- **Request editor and replay.** Edit the method, URL, parameters, headers and JSON body, then replay the request. You can export it as cURL or `fetch` (with environment-variable placeholders instead of secrets) and save templates.
- **Database explorer.** Browse tables and views with search, sorting, filters, pagination, column visibility, a JSON viewer, and copy/insert/edit/delete. Every call runs through RLS using credentials you provide, and operations are labeled **READ**, **WRITE** or **DELETE**.
- **Schema viewer.** A foreign-key tree with columns, types, nullability, defaults, primary and foreign keys, and indexes.
- **RLS viewer.** Policies per table grouped by SELECT, INSERT, UPDATE and DELETE, with their SQL definitions. Tables with RLS disabled are called out.
- **History.** Search (`status:4xx`, `method:post`, `api:rpc`), filter, pin, clear, and export as HAR or JSON, with a retention limit (500 requests by default).

Keyboard shortcuts: **Ctrl/⌘ K** command palette · **Ctrl/⌘ P** search requests · **Ctrl/⌘ R** refresh · **Esc** close inspector · **↑/↓** or **j/k** move through requests.

## 2. Architecture

```
                        ┌───────────────────────── target tab (your app) ─────────────────────────┐
                        │  agent (MAIN world): wraps fetch / XHR / WebSocket                      │
                        │  └─ lib/agent-core.js: redact + classify BEFORE anything leaves the page│
                        └───────┬───────────────────────┬───────────────────────────┬─────────────┘
                   extension    │           bookmarklet │ (local)       bookmarklet │ (cloud)
                                ▼                       ▼                           ▼
          relay.js → service worker            local bridge (127.0.0.1)     /api/capture (Vercel)
          (re-sanitizes, rate-limits)          in-memory ring buffer        signed token → re-sanitize
                                │                       │ SSE                       │ → Supabase (RLS)
                                ▼                       ▼                           ▼ polling
                        ┌──────────────────────── Supa Inspector dashboard ───────────────────────┐
                        │  one store, three sources: Extension · Local · Cloud (re-sanitizes)     │
                        │  Database explorer ──► your project's PostgREST, with YOUR anon key/JWT │
                        └─────────────────────────────────────────────────────────────────────────┘
```

The core idea: **one redaction implementation, applied at every hop.** `lib/agent-core.js` is plain, dependency-free JavaScript. `scripts/build-agent.mjs` inlines it into the page agent (`/agent.js`, the bridge's `/agent.js`, `extension/generated/agent.js`) and the extension service worker. The Next.js server, the local bridge and the dashboard import the same file. Redaction is idempotent, so re-applying it downstream is safe.

| Path | Purpose |
|---|---|
| `lib/agent-core.js` | Secret redaction, Supabase URL classification, entry sanitizing |
| `lib/agent-main.js` | In-page agent: fetch/XHR/WebSocket capture, batching, badge, in-tab replay |
| `app/api/capture` | Token-authenticated, size- and rate-limited ingest (cloud mode) |
| `app/api/requests`, `sessions`, `templates`, `settings`, `health` | Dashboard APIs (Supabase Auth + RLS) |
| `app/agent.js` | Serves the agent to cloud bookmarklets after validating the token |
| `local-bridge/server.mjs` | Zero-dependency loopback bridge (HTTP POST in, Server-Sent Events out) |
| `extension/` | Manifest V3 extension |
| `components/`, `lib/client/` | Dashboard UI, store, sources, PostgREST explorer client |
| `supabase/migrations/` | Storage for the inspector itself |
| `supabase/target-project/` | Optional read-only metadata helper for the project you inspect |

**Why HTTP plus SSE for the local bridge rather than WebSockets?** Both directions work from any page, from MV3 service workers and from `EventSource`, with no dependencies and no keep-alive workarounds. The architecture is transport-agnostic, so a WebSocket bridge can be added as another source.

## 3. Local development

```bash
npm install
npm run dev          # dashboard only, http://localhost:3000
npm run bridge       # local bridge only
npm run local        # both
npm test             # redaction unit tests + agent→bridge end-to-end test
npm run typecheck
npm run build
```

`npm run gen` regenerates the agent bundles from `lib/agent-core.js` and `lib/agent-main.js`. It runs automatically before `dev`, `local`, `build`, `test` and `typecheck`. The generated files are committed so the extension can be loaded without a build.

Extension and local modes need **no environment variables**.

## 4. Supabase setup (cloud mode only)

Cloud mode stores redacted history in a Supabase project that belongs to the inspector. Use a separate project from the apps you inspect; the free tier is fine.

1. Create a project at https://supabase.com.
2. Open **SQL Editor**, paste `supabase/migrations/0001_supa_inspector.sql`, and run it. This creates:
   - `captured_requests`, indexed for per-user newest-first history, API-type filters, pinned items and URL search (trigram)
   - `capture_sessions`, one row per bookmarklet connection (the token itself is never stored)
   - `request_templates` and `inspector_settings`
   - RLS on every table (users only see their own rows and may only change `pinned`)
   - `prune_captured_requests()` retention and `touch_capture_session()`, executable only by the server
3. **Authentication → Providers:** keep Email enabled. For personal use, you may disable "Confirm email".
4. **Authentication → URL Configuration:** add your dashboard URL (for example `https://your-app.vercel.app`) to Site URL and Redirect URLs, for magic links.
5. Copy the project URL, anon/publishable key and service-role/secret key from **Project Settings → API**.

**Optional, in the project you inspect.** To see indexes, table kinds and RLS policy definitions, run `supabase/target-project/optional_metadata.sql` there. It is `SECURITY INVOKER`, read-only, returns catalog metadata only, and is executable by signed-in users only. Remove it with `drop function public.supa_inspector_metadata(text[]);`.

## 5. Vercel deployment

1. Push this repository to GitHub/GitLab/Bitbucket.
2. In Vercel: **Add New → Project**, import the repo. The framework is auto-detected as Next.js, and the build command stays `npm run build`.
3. Add the environment variables from section 6 (Production and Preview).
4. Deploy, then open `https://<your-app>/api/health`. All three `cloud` flags should be `true`.
5. Sign in at `/login`, open **Connection → Cloud**, and create a bookmarklet.

The extension's dashboard bridge is registered for whatever dashboard origin you connect from the popup, so a Vercel URL works the same way as localhost.

## 6. Environment variables

| Variable | Required for | Exposure | Description |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | cloud | public | URL of the inspector's own Supabase project |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | cloud | public | Its anon or publishable key (dashboard sign-in) |
| `SUPABASE_SERVICE_ROLE_KEY` | cloud | **server only** | Used only by `/api/capture` and `/agent.js`, after token verification. Never prefix with `NEXT_PUBLIC_`. |
| `CAPTURE_TOKEN_SECRET` | cloud | **server only** | At least 32 characters; HMAC key for connection tokens. `openssl rand -base64 48`. Rotating it invalidates every bookmarklet. |
| `NEXT_PUBLIC_APP_URL` | optional | public | Canonical origin used in generated bookmarklets. Defaults to the request origin. |
| `CAPTURE_MAX_BODY_BYTES` | optional | server | Per-body storage cap (default 65536, max 1 MB) |
| `CAPTURE_RATE_LIMIT_PER_MIN` | optional | server | Entries per connection per minute per instance (default 600) |
| `BRIDGE_PORT` | optional | bridge | Local bridge port (default 8787) |
| `BRIDGE_TOKEN` | optional | bridge | Fixed pairing token (at least 16 characters); random per start otherwise |
| `BRIDGE_MAX_REQUESTS` | optional | bridge | Ring-buffer size (default 500) |

Copy `.env.example` to `.env.local` for local cloud-mode development.

## 7. Bookmarklet installation

1. Dashboard → **Connection**.
2. **Cloud:** sign in, choose an expiry (1–72 h), click **Create bookmarklet**. **Local:** paste the bridge URL and token, then click **Save**.
3. Drag the green button to your bookmarks bar. (Clicking it in the dashboard only shows a hint.)
4. Open your app and click the bookmark. A small badge in the bottom-right corner shows the capture count, pause/resume, and any errors.

Cloud tokens are shown once, never stored, and can be revoked from the Connection page. When a token expires, clicking the bookmarklet shows an alert that tells you to create a new one.

**If nothing loads:** your app's Content-Security-Policy is blocking external scripts (`script-src`) or requests (`connect-src`). The badge and an alert say so. Use the extension, which runs regardless of the page's CSP.

## 8. Chrome extension installation

1. `chrome://extensions` → **Developer mode** → **Load unpacked** → select `extension/`.
2. Open the dashboard → extension popup → **Connect this dashboard**. Chrome asks for permission for that origin.
3. In your app's tab → popup → **Capture: ON**. Chrome asks for permission for that site. Reload the tab to capture from the first request.

The popup shows connection status, the target site, and the capture toggle. The **Also forward captures** section can additionally send captures to the local bridge, or to cloud mode by pasting a cloud bookmarklet.

**Replay in target tab:** in the Edit & Replay tab, choose "In target tab: …". The request runs inside your app's page. The extension fills redacted `Authorization`/`apikey` headers with the values that page itself last sent to the same origin, so those values never reach the dashboard.

To produce a zip for sharing: `npm run package:extension`.

## 9. Security model

**Captured:** method, URL, status, timing, headers, and text bodies up to the configured limit for fetch, XHR and Realtime WebSocket frames. By default only Supabase endpoints are captured (`/rest/v1`, `/auth/v1`, `/storage/v1`, `/realtime/v1`, `/functions/v1`, `/graphql/v1`). Binary bodies, uploads and streams are summarized rather than captured.

**Redacted, everywhere, before leaving the page:**
- Header and JSON keys: `authorization`, `cookie`, `set-cookie`, `apikey`, `service_role`, `access_token`, `refresh_token`, `id_token`, `provider_token`, `password`, `secret`, `private_key`, `client_secret`, `session`, `code_verifier`, and any key ending in `_token`.
- Values anywhere: JWTs, `sb_secret_`/`sb_publishable_` keys, Bearer/Basic credentials, PEM private keys, and Stripe/AWS/GitHub/Slack/Google key formats.
- URLs: sensitive query parameters, OAuth fragments, and `user:pass@`.

JWTs become `[REDACTED:jwt role=…]`, keeping only the role claim. A `service_role` key seen in browser traffic raises a critical warning. You can test the redactor live on the dashboard's Security page.

**Where data goes:**

| Mode | Leaves the machine | Stored | Retention |
|---|---|---|---|
| Extension | No | Dashboard tab memory | Until reload; max N requests |
| Local bridge | No (loopback only) | Bridge memory | Until the bridge stops; ring buffer |
| Cloud | Yes, already redacted | Your inspector project, protected by RLS | Newest N unpinned plus max days; pinned kept |

**Credentials used:**
- **Capture:** a write-only HMAC-signed connection token (cloud) bound to a revocable session row, a loopback pairing token (local), or none (extension).
- **Dashboard APIs:** your Supabase Auth session, with every query running under RLS as you.
- **Database explorer:** the anon/publishable key and optional user JWT you paste. They are kept in `sessionStorage` for that tab only and sent only to the URL you entered. Service-role and `sb_secret_` keys are rejected before any request.
- **The server's service-role key** is used only to insert verified captures and to prune.

**Hardening:**
- `/api/capture`: constant-time signature check, expiry and revocation checks, body and batch size limits, per-session rate limit, server-side re-redaction, and idempotent upserts.
- Local bridge: bound to 127.0.0.1, Host-header allowlist (DNS-rebinding defense), token required.
- Extension: popup-only command channel, and replay commands only ever come from the service worker, never from the page.
- Dashboard: `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `nosniff`.

## 10. Limitations

- **Bookmarklet and CSP.** Pages with a strict `script-src`/`connect-src` block the bookmarklet. Use the extension.
- **Late attach.** The bookmarklet, and the extension before a reload, only see requests made after injection.
- **Page-level visibility only.** Requests from Service Workers, Web Workers or iframes on other origins aren't captured. Timing can't separate DNS, TLS and queueing.
- **Response bodies.** Only text types; bodies over 5 MB or taking more than 15 s to read are skipped. Streaming (SSE) responses aren't captured.
- **Direct replay and CORS.** Replay from the dashboard needs the target to allow cross-origin requests. Supabase does; your own APIs may not, so use in-tab replay through the extension.
- **Schema without the helper.** PostgREST's OpenAPI doesn't expose indexes, policies or view/table kind. Views are inferred from missing write endpoints. Some newer projects restrict OpenAPI for anon keys, in which case you should provide a user token or install the helper.
- **Rate limiting** in cloud mode is per serverless instance; retention bounds storage regardless.
- **Extension mode history** lives in the dashboard tab and clears on reload. Forward to the local bridge or cloud to keep it.
- Only the `public` schema is explored.

## 11. Local-only mode

`npm run local` (or `npm run dev` plus `npm run bridge`) gives you a fully local setup: dashboard on localhost, capture through the extension or the loopback bridge, nothing written to disk, and no cloud credentials configured at all. Leave the cloud environment variables unset and cloud features simply show "not configured".

To pin the bridge token across restarts: `BRIDGE_TOKEN=some-long-local-token npm run local`.

## 12. Future roadmap

- A per-request diff view ("compare with previous call to this endpoint").
- An RLS test harness: run the same query as anon, as user A and as user B, and compare the results.
- An IndexedDB-backed history for extension mode.
- A WebSocket transport for the bridge and live cloud streaming through Supabase Realtime instead of polling.
- DevTools panel integration (`chrome.devtools.network`) as another capture source.
- Multi-schema support, Storage bucket browser, and an Edge Function log viewer.
- Firefox build (MV3 with `browser_specific_settings`).
- Published extension on the Chrome Web Store.

---

### Troubleshooting

| Symptom | Fix |
|---|---|
| "Extension not detected on this page" | Popup → **Connect this dashboard**, then reload the dashboard |
| Extension on but no rows | Reload the target tab after turning capture on; check the scope in Settings (default: Supabase only) |
| "Local bridge unavailable" | Run `npm run bridge`; check that the port matches Connection → Local bridge |
| Bookmarklet alert about CSP | Use the extension |
| `/api/health` shows `false` flags | Set the missing environment variables in Vercel and redeploy |
| 503 "tables or functions are missing" | Run the migration in the inspector project |
| Explorer: "service_role key" error | Intended. Use the anon key plus a user access token. |
| Delete/update says "No rows were affected" | RLS filtered the row (PostgREST reports this as a successful response with zero rows) |
