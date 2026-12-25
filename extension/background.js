import './generated/core.js';

const core = self.SupaInspectorCore;
const dashPorts = new Set();
const targetPorts = new Map();   // tabId -> port
const pendingReplays = new Map(); // reqId -> dashboard port
const rate = new Map();
const RATE_PER_MIN = 3000;

const DEFAULTS = { scope: 'supabase', maxBodyBytes: 65536, dashboardUrl: 'http://localhost:3000', dashboardOrigins: [], forward: { mode: 'none', url: '', token: '' } };

async function settings() { return { ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) }; }
async function enabledTabs() { return (await chrome.storage.session.get('enabledTabs')).enabledTabs || {}; }
async function setEnabled(tabId, on) {
  const t = await enabledTabs();
  if (on) t[tabId] = true; else delete t[tabId];
  await chrome.storage.session.set({ enabledTabs: t });
}

function originPattern(url) { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? `${u.origin}/*` : null; } catch { return null; } }
function scriptId(pattern) { return 'si-' + pattern.replace(/[^a-z0-9]/gi, '_').slice(0, 80); }

async function ensureTargetScripts(pattern) {
  const id = scriptId(pattern);
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [id, id + '-relay'] });
  if (existing.length === 2) return;
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: existing.map((s) => s.id) });
  await chrome.scripting.registerContentScripts([
    { id: id + '-relay', matches: [pattern], js: ['relay.js'], runAt: 'document_start', world: 'ISOLATED', persistAcrossSessions: true },
    { id, matches: [pattern], js: ['generated/agent.js'], runAt: 'document_start', world: 'MAIN', persistAcrossSessions: true },
  ]);
}

async function maybeRemoveTargetScripts(pattern) {
  const enabled = await enabledTabs();
  const tabs = await Promise.all(Object.keys(enabled).map((id) => chrome.tabs.get(Number(id)).catch(() => null)));
  if (tabs.some((t) => t && originPattern(t.url) === pattern)) return;
  const id = scriptId(pattern);
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [id, id + '-relay'] });
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: existing.map((s) => s.id) });
}

async function ensureDashboardScript(origins) {
  const id = 'si-dashboard';
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [id] });
  if (origins.length) {
    await chrome.scripting.registerContentScripts([{ id, matches: origins.map((o) => `${o}/*`), js: ['dashboard-bridge.js'], runAt: 'document_start', persistAcrossSessions: true }]);
  }
}

async function targetList() {
  const enabled = await enabledTabs();
  const ids = new Set([...Object.keys(enabled).map(Number), ...targetPorts.keys()]);
  const tabs = await Promise.all([...ids].map((id) => chrome.tabs.get(id).catch(() => null)));
  return tabs.filter(Boolean).map((t) => ({ tabId: t.id, title: t.title || t.url, url: t.url, enabled: !!enabled[t.id] }));
}

async function broadcastTargets(type = 'targets') {
  const targets = await targetList();
  for (const p of dashPorts) { try { p.postMessage({ type, targets }); } catch { dashPorts.delete(p); } }
}

async function sendConfig(tabId) {
  const port = targetPorts.get(tabId);
  if (!port) return;
  const [s, enabled] = await Promise.all([settings(), enabledTabs()]);
  try { port.postMessage({ type: 'config', enabled: !!enabled[tabId], scope: s.scope, maxBodyBytes: s.maxBodyBytes }); } catch { targetPorts.delete(tabId); }
}

let fwdQueue = [];
let fwdTimer = null;
let fwdError = null;
function forward(entries) {
  fwdQueue.push(...entries);
  if (fwdQueue.length > 1000) fwdQueue = fwdQueue.slice(-1000);
  if (!fwdTimer) fwdTimer = setTimeout(flushForward, 800);
}
async function flushForward() {
  fwdTimer = null;
  const s = await settings();
  if (s.forward.mode === 'none' || !s.forward.url) { fwdQueue = []; return; }
  while (fwdQueue.length) {
    const batch = fwdQueue.splice(0, 25);
    try {
      const r = await fetch(s.forward.url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-supa-inspector-token': s.forward.token }, body: JSON.stringify({ entries: batch, agent: 'extension' }) });
      fwdError = r.ok ? null : `Forwarding failed: HTTP ${r.status}${r.status === 401 ? ' (token expired or invalid)' : ''}`;
      if (!r.ok) { fwdQueue = []; break; }
    } catch {
      fwdError = `Forwarding failed: ${s.forward.mode === 'local' ? 'local bridge unreachable — is `npm run bridge` running?' : 'cloud endpoint unreachable'}`;
      fwdQueue = []; break;
    }
  }
}

function allow(tabId, n) {
  const now = Date.now();
  const w = rate.get(tabId);
  if (!w || now - w.start > 60000) { rate.set(tabId, { start: now, count: n }); return true; }
  w.count += n;
  return w.count <= RATE_PER_MIN;
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'target') {
    const tabId = port.sender?.tab?.id;
    if (tabId == null) return port.disconnect();
    targetPorts.set(tabId, port);
    sendConfig(tabId);
    port.onMessage.addListener(async (m) => {
      if (m.type === 'ready') return sendConfig(tabId);
      if (m.type === 'capture' && Array.isArray(m.entries)) {
        const enabled = await enabledTabs();
        if (!enabled[tabId] || !allow(tabId, m.entries.length)) return;
        const s = await settings();
        const entries = m.entries.slice(0, 50).map((e) => core.sanitizeEntry(e, { maxBody: s.maxBodyBytes }));
        for (const p of dashPorts) { try { p.postMessage({ type: 'capture', entries }); } catch { dashPorts.delete(p); } }
        if (s.forward.mode !== 'none') forward(entries);
        return;
      }
      if (m.type === 'replay-result') {
        const dash = pendingReplays.get(m.reqId);
        if (!dash) return;
        pendingReplays.delete(m.reqId);
        const result = m.result || {};
        if (result.entry) result.entry = core.sanitizeEntry(result.entry, { maxBody: (await settings()).maxBodyBytes });
        try { dash.postMessage({ type: 'replay-result', reqId: m.reqId, result }); } catch { }
      }
    });
    port.onDisconnect.addListener(() => { if (targetPorts.get(tabId) === port) targetPorts.delete(tabId); broadcastTargets(); });
    broadcastTargets();
    return;
  }

  if (port.name === 'dashboard') {
    dashPorts.add(port);
    broadcastTargets('hello');
    port.onMessage.addListener(async (m) => {
      if (m.type === 'hello') { try { port.postMessage({ type: 'hello', targets: await targetList() }); } catch { } return; }
      if (m.type === 'config') {
        const scope = m.scope === 'all' ? 'all' : 'supabase';
        const maxBodyBytes = Math.min(1048576, Math.max(1024, Number(m.maxBodyBytes) || 65536));
        await chrome.storage.local.set({ scope, maxBodyBytes });
        for (const id of targetPorts.keys()) sendConfig(id);
        return;
      }
      if (m.type === 'replay') {
        const target = targetPorts.get(Number(m.tabId));
        const enabled = await enabledTabs();
        if (!target || !enabled[m.tabId]) {
          try { port.postMessage({ type: 'replay-result', reqId: m.reqId, result: { error: 'That tab is not capturing anymore. Turn capture on in the extension popup.' } }); } catch { }
          return;
        }
        pendingReplays.set(m.reqId, port);
        target.postMessage({ type: 'replay', reqId: m.reqId, request: m.request });
        setTimeout(() => pendingReplays.delete(m.reqId), 35000);
      }
    });
    port.onDisconnect.addListener(() => dashPorts.delete(port));
  }
});

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.url || !sender.url.startsWith(chrome.runtime.getURL('popup.html'))) return;
  (async () => {
    if (m.type === 'status') {
      const [s, enabled] = await Promise.all([settings(), enabledTabs()]);
      return { dashboards: dashPorts.size, enabled: !!enabled[m.tabId], agentConnected: targetPorts.has(m.tabId), settings: s, fwdError };
    }
    if (m.type === 'set-capture') {
      const pattern = originPattern(m.url);
      if (!pattern) return { error: 'Only http(s) pages can be inspected.' };
      if (m.enabled) {
        await ensureTargetScripts(pattern);
        await setEnabled(m.tabId, true);
        if (!targetPorts.has(m.tabId)) {
          await chrome.scripting.executeScript({ target: { tabId: m.tabId }, files: ['relay.js'] }).catch(() => {});
          await chrome.scripting.executeScript({ target: { tabId: m.tabId }, files: ['generated/agent.js'], world: 'MAIN' }).catch(() => {});
        }
      } else {
        await setEnabled(m.tabId, false);
        await maybeRemoveTargetScripts(pattern);
      }
      await sendConfig(m.tabId);
      await broadcastTargets();
      return { ok: true };
    }
    if (m.type === 'connect-dashboard') {
      const u = new URL(m.url);
      const s = await settings();
      const origins = [...new Set([...s.dashboardOrigins, u.origin])];
      await chrome.storage.local.set({ dashboardOrigins: origins, dashboardUrl: `${u.origin}/` });
      await ensureDashboardScript(origins);
      await chrome.scripting.executeScript({ target: { tabId: m.tabId }, files: ['dashboard-bridge.js'] }).catch(() => {});
      return { ok: true };
    }
    if (m.type === 'disconnect-dashboard') {
      const s = await settings();
      const origins = s.dashboardOrigins.filter((o) => o !== m.origin);
      await chrome.storage.local.set({ dashboardOrigins: origins });
      await ensureDashboardScript(origins);
      await chrome.permissions.remove({ origins: [`${m.origin}/*`] }).catch(() => {});
      return { ok: true };
    }
    if (m.type === 'save-forward') {
      await chrome.storage.local.set({ forward: m.forward });
      fwdError = null;
      return { ok: true };
    }
    return { error: 'Unknown command' };
  })().then(reply, (e) => reply({ error: String(e && e.message || e) }));
  return true;
});

chrome.tabs.onRemoved.addListener(async (tabId) => { await setEnabled(tabId, false); targetPorts.delete(tabId); broadcastTargets(); });
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.status === 'complete' || info.title) broadcastTargets(); });

chrome.runtime.onStartup.addListener(async () => ensureDashboardScript((await settings()).dashboardOrigins));
chrome.runtime.onInstalled.addListener(async () => ensureDashboardScript((await settings()).dashboardOrigins));
