const $ = (id) => document.getElementById(id);
const send = (m) => chrome.runtime.sendMessage(m);
let tab = null;
let status = null;

function originOf(url) { try { return new URL(url).origin; } catch { return null; } }
function showError(msg) { $('error').hidden = !msg; $('error').textContent = msg || ''; }

async function refresh() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  status = await send({ type: 'status', tabId: tab?.id });
  const origin = originOf(tab?.url || '');
  const inspectable = !!origin && /^https?:/.test(tab.url);
  const isDashboard = inspectable && status.settings.dashboardOrigins.includes(origin);

  $('dot').className = 'dot ' + (status.dashboards ? 'on' : 'off');
  $('status').textContent = status.dashboards ? `Connected (${status.dashboards} dashboard${status.dashboards > 1 ? 's' : ''})` : 'No dashboard open';
  $('target').textContent = inspectable ? new URL(tab.url).host : 'This page cannot be inspected';
  $('target').title = tab?.url || '';

  const cap = $('capture');
  cap.disabled = !inspectable || isDashboard;
  cap.setAttribute('aria-checked', String(status.enabled));
  cap.textContent = status.enabled ? 'ON' : 'OFF';

  $('connect').hidden = !inspectable || isDashboard;
  $('hint').textContent = isDashboard
    ? 'This is a connected dashboard. Switch to your app tab to start capturing.'
    : status.enabled
      ? (status.agentConnected ? 'Capturing Supabase traffic from this tab. Reload the page to capture from the first request.' : 'Reload this tab to start capturing.')
      : 'Turn capture on for the tab running your app. Only Supabase requests are captured unless you change the scope in the dashboard.';

  const f = status.settings.forward;
  $('fwd-mode').value = f.mode; $('fwd-url').value = f.url; $('fwd-token').value = f.token;
  syncFwd();
  $('fwd-status').textContent = status.fwdError || '';
}

async function withPermission(origin) {
  const pattern = `${origin}/*`;
  if (await chrome.permissions.contains({ origins: [pattern] })) return true;
  return chrome.permissions.request({ origins: [pattern] });
}

$('capture').addEventListener('click', async () => {
  showError(null);
  const enable = !status.enabled;
  if (enable && !(await withPermission(originOf(tab.url)))) return showError('Permission for this site was not granted, so capture cannot start.');
  const r = await send({ type: 'set-capture', tabId: tab.id, url: tab.url, enabled: enable });
  if (r?.error) showError(r.error);
  refresh();
});

$('connect').addEventListener('click', async () => {
  showError(null);
  const origin = originOf(tab.url);
  if (!(await withPermission(origin))) return showError('Permission was not granted.');
  const r = await send({ type: 'connect-dashboard', tabId: tab.id, url: tab.url });
  if (r?.error) showError(r.error); else setTimeout(refresh, 300);
});

$('open').addEventListener('click', async () => {
  const url = status?.settings.dashboardUrl || 'http://localhost:3000/';
  const tabs = await chrome.tabs.query({ url: `${originOf(url)}/*` }).catch(() => []);
  if (tabs[0]) { await chrome.tabs.update(tabs[0].id, { active: true }); await chrome.windows.update(tabs[0].windowId, { focused: true }); }
  else await chrome.tabs.create({ url });
  window.close();
});

function syncFwd() {
  const mode = $('fwd-mode').value;
  $('fwd-url-l').hidden = $('fwd-token-l').hidden = mode === 'none';
}
$('fwd-mode').addEventListener('change', () => {
  syncFwd();
  if ($('fwd-mode').value === 'local' && !$('fwd-url').value) $('fwd-url').value = 'http://127.0.0.1:8787/capture';
});
$('fwd-save').addEventListener('click', async () => {
  const mode = $('fwd-mode').value;
  let url = $('fwd-url').value.trim();
  let token = $('fwd-token').value.trim();
  const m = token.match(/(https?:\/\/[^"'\s]+?)\/agent\.js\?t=([^"'&\s]+)/);
  if (m) { url = `${m[1]}/api/capture`; token = decodeURIComponent(m[2]); }
  if (mode !== 'none') {
    try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) throw 0; } catch { $('fwd-status').textContent = 'Enter a valid endpoint URL.'; return; }
    if (!token) { $('fwd-status').textContent = 'A token is required.'; return; }
    if (mode === 'cloud' && !(await withPermission(new URL(url).origin))) { $('fwd-status').textContent = 'Permission for the cloud endpoint was not granted.'; return; }
  }
  await send({ type: 'save-forward', forward: { mode, url, token } });
  $('fwd-status').textContent = mode === 'none' ? 'Forwarding off.' : 'Saved. New captures will also be forwarded.';
  $('fwd-url').value = url; $('fwd-token').value = token;
});

refresh();
