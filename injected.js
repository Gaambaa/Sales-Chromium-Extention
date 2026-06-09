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
    console.log('[ManillasTimer] venta capturada → ids:', ids, '| nota:', JSON.stringify(sale_note));
    window.postMessage({ type: 'MANILLA_SALE', ids, sale_note }, '*');
  }

  // Lee el cuerpo cuando viene DENTRO de un objeto Request (fetch(new Request(...))).
  // .formData() sirve para multipart y urlencoded; si falla, cae a texto plano.
  function captureFromRequest(req) {
    req.clone().formData()
      .then(fd => {
        const ids = fd.getAll('ids[]');
        const sale_note = fd.get('sale_note') || '';
        if (ids.length > 0) notify(ids, sale_note);
      })
      .catch(() => {
        req.clone().text()
          .then(text => {
            const { ids, sale_note } = parseBody(text);
            if (ids.length > 0) notify(ids, sale_note);
          })
          .catch(() => { /* cuerpo ilegible, ignorar */ });
      });
  }

  // ── Fetch ────────────────────────────────────────────────────────────────

  const origFetch = window.fetch;
  window.fetch = function (...args) {
    const req  = args[0];
    const opts = args[1] || {};
    const url    = req instanceof Request ? req.url : String(req);
    const method = (opts.method || (req instanceof Request ? req.method : 'GET')).toUpperCase();

    if (url.includes(SALE_PATH) && method === 'POST') {
      console.log('[ManillasTimer] POST de venta detectado (fetch)');
      if (opts.body !== undefined && opts.body !== null) {
        const { ids, sale_note } = parseBody(opts.body);
        if (ids.length > 0) notify(ids, sale_note);
      } else if (req instanceof Request) {
        captureFromRequest(req);   // el cuerpo viene dentro del Request
      }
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
      console.log('[ManillasTimer] POST de venta detectado (XHR)');
      const { ids, sale_note } = parseBody(body);
      if (ids.length > 0) notify(ids, sale_note);
    }
    return origSend.call(this, body);
  };
})();
