// Content script en mundo aislado: recibe de injected.js los envíos de la página
// (apenas se envían) y los pasa al background:
//  - si coinciden con la venta configurada → 'new_sale'
//  - si está activo "Aprender venta" → 'capture' (para elegirla en Opciones)
// Si el servidor después rechaza el envío → 'request_rejected' (borra lo creado).
(function () {
  'use strict';
  let cfg = null;

  const load = () => chrome.storage.local.get('config').then(({ config }) => { cfg = config || {}; });
  load();
  chrome.storage.onChanged.addListener((c) => { if (c.config) cfg = c.config.newValue || {}; });

  const trimPath = (p) => String(p || '').replace(/\/+$/, '') || '/';

  window.addEventListener('message', async (event) => {
    if (event.source !== window) return;
    const d = event.data;
    if (d && d.type === 'SALES_TIMER_REJECTED' && d.reqId) {
      chrome.runtime.sendMessage({ type: 'request_rejected', reqId: d.reqId });
      return;
    }
    if (!d || d.type !== 'SALES_TIMER_REQUEST' || !d.fields) return;
    if (!cfg) await load();

    let path;
    try { path = new URL(d.url).pathname; } catch (_) { return; }

    if (cfg.learning) {
      chrome.runtime.sendMessage({
        type: 'capture',
        req: { reqId: d.reqId, method: d.method, path, fields: shorten(d.fields) },
      });
    }

    const isSale = cfg.salePath
      && trimPath(path) === trimPath(cfg.salePath)
      && d.method === (cfg.saleMethod || 'POST');
    if (!isSale) return;

    const ids  = d.fields[cfg.idsField] || [];
    const name = (d.fields[cfg.nameField] || [])[0] || '';
    if (ids.length) chrome.runtime.sendMessage({ type: 'new_sale', ids, sale_note: name, saleId: d.reqId });
  });

  // Para mostrar en Opciones: máx. 40 campos y 20 valores de 120 caracteres.
  function shorten(fields) {
    const out = {};
    for (const k of Object.keys(fields).slice(0, 40)) {
      out[k] = fields[k].slice(0, 20).map(v => v.length > 120 ? v.slice(0, 120) + '…' : v);
    }
    return out;
  }
})();
