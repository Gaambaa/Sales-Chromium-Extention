// Corre en el contexto de la página — puede interceptar window.fetch y XHR
(function () {
  'use strict';

  // Ruta del endpoint que procesa la venta. Reemplázala por la de tu sitio (ver README).
  const SALE_PATH = '/tu-endpoint/de-venta';

  function parseBody(body) {
    const ids = [];
    let sale_note = '';

    if (body instanceof FormData) {
      ids.push(...body.getAll('ids[]'));
      sale_note = body.get('sale_note') || '';
    } else if (typeof body === 'string') {
      try {
        const params = new URLSearchParams(body);
        ids.push(...params.getAll('ids[]'));
        sale_note = params.get('sale_note') || '';
      } catch (_) { /* ignorar */ }
    }

    return { ids, sale_note };
  }

  function notify(ids, sale_note) {
    window.postMessage({ type: 'MANILLA_SALE', ids, sale_note }, '*');
  }

  // ── Fetch ────────────────────────────────────────────────────────────────

  const origFetch = window.fetch;
  window.fetch = function (...args) {
    const req  = args[0];
    const opts = args[1] || {};
    const url    = req instanceof Request ? req.url : String(req);
    const method = (opts.method || (req instanceof Request ? req.method : 'GET')).toUpperCase();

    if (url.includes(SALE_PATH) && method === 'POST') {
      const body = opts.body !== undefined ? opts.body
                 : (req instanceof Request ? null : null);
      const { ids, sale_note } = parseBody(body);
      if (ids.length > 0) notify(ids, sale_note);
    }

    return origFetch.apply(this, args);
  };

  // ── XMLHttpRequest ───────────────────────────────────────────────────────

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this._mtMethod = method ? method.toUpperCase() : 'GET';
    this._mtUrl    = String(url);
    return origOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (body) {
    if (this._mtMethod === 'POST' && this._mtUrl.includes(SALE_PATH)) {
      const { ids, sale_note } = parseBody(body);
      if (ids.length > 0) notify(ids, sale_note);
    }
    return origSend.call(this, body);
  };
})();
