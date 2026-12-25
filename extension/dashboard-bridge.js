(() => {
  if (window.__supaInspectorDashBridge) return;
  window.__supaInspectorDashBridge = true;
  let port = null;
  const toPage = (m) => window.postMessage({ __supaInspectorExtToDash: true, ...m }, location.origin);

  function connect() {
    try { port = chrome.runtime.connect({ name: 'dashboard' }); } catch { port = null; toPage({ type: 'disconnected' }); return; }
    port.onMessage.addListener(toPage);
    port.onDisconnect.addListener(() => { port = null; toPage({ type: 'disconnected' }); });
  }
  connect();

  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== location.origin) return;
    const d = e.data;
    if (!d || d.__supaInspectorDash !== true) return;
    if (!port) connect();
    try { port?.postMessage(d); } catch { port = null; }
  });
})();
