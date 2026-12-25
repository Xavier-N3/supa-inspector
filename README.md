# Supa Inspector

Like the Network tab in DevTools, but for Supabase. It shows every REST, RPC, Auth, Storage, Realtime and Edge Function call your app makes, and lets you edit and replay them.

- **Requests**: filters decoded into plain language, formatted bodies, HAR export, and a warning when a `service_role` key shows up in the browser
- **Replay**: edit a request and send it again, or copy it as cURL or `fetch`
- **Database**: browse tables through RLS with your own credentials
- **Schema and RLS**: foreign keys, indexes and policies per table

Tokens and keys are redacted before anything leaves the page.

## Run it

Needs Node 20+ and Chrome, Edge or Brave.

```
npm install
npm run local
```

1. Open `chrome://extensions`, turn on Developer mode and load the `extension/` folder.
2. Open <http://localhost:3000>, click the extension and choose **Connect this dashboard**.
3. Go to your app's tab, turn **Capture** on and reload.

There's also a bookmarklet if you don't want to install the extension. Hosting, team mode and the security notes are in [GUIDE.md](GUIDE.md).

## Stack

Next.js and TypeScript for the dashboard, a Manifest V3 extension, and a local Node bridge between them.

Tests: `npm test`

Only use it on apps you own or are allowed to test.
