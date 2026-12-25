(() => {
  if (window.__supaInspectorRelay) return;
  window.__supaInspectorRelay = true;
  let port = null;

  function connect() {
    try { port = chrome.runtime.connect({ name: 'target' }); } catch { port = null; return; }
    port.onMessage.addListener((m) => {
      if (m.type === 'config') window.postMessage({ __supaInspectorExt: 'config', enabled: !!m.enabled, scope: m.scope, maxBodyBytes: m.maxBodyBytes }, '*');
      else if (m.type === 'replay') window.postMessage({ __supaInspectorExt: 'replay', reqId: m.reqId, request: m.request }, '*');
    });
    port.onDisconnect.addListener(() => {
      port = null;
      window.postMessage({ __supaInspectorExt: 'config', enabled: false }, '*');
    });
  }
  connect();

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || typeof e.data !== 'object') return;
    const d = e.data;
    if (!port) return;
    try {
      if (d.__supaInspector === 'capture' && Array.isArray(d.entries)) port.postMessage({ type: 'capture', entries: d.entries.slice(0, 50) });
      else if (d.__supaInspector === 'replay-result' && typeof d.reqId === 'string') port.postMessage({ type: 'replay-result', reqId: d.reqId, result: d.result });
      else if (d.__supaInspector === 'agent-ready') port.postMessage({ type: 'ready' });
    } catch { port = null; }
  });
})();
