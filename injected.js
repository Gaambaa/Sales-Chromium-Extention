// Corre en el mundo de la PÁGINA del sistema de ventas (content script world:MAIN),
// así puede enganchar window.fetch y XMLHttpRequest. No tiene acceso a chrome.*:
// cada envío (POST/PUT/PATCH) que el servidor acepta se pasa a bridge.js con
// window.postMessage, y bridge.js decide si es una venta.
(function () {
  'use strict';
  if (window.__salesTimerHooked) return;
  window.__salesTimerHooked = true;

  const METHODS = ['POST', 'PUT', 'PATCH'];
  const MSG = 'SALES_TIMER_REQUEST';
  const MSG_REJECTED = 'SALES_TIMER_REJECTED';

  // Cuerpo → { campo: [valores] }. Formularios conservan el nombre del campo tal
  // cual (ej. "ids[]"); en JSON los objetos anidados se unen con "." y las listas
  // con "[]" (ej. {"items":[{"id":1}]} → "items[].id").
  function fieldsFromJson(value) {
    const out = {};
    (function walk(v, path) {
      if (Array.isArray(v))                 v.forEach(x => walk(x, path + '[]'));
      else if (v && typeof v === 'object')  for (const k of Object.keys(v)) walk(v[k], path ? `${path}.${k}` : k);
      else if (v !== null && v !== undefined) (out[path || '(valor)'] ||= []).push(String(v));
    })(value, '');
    return out;
  }

  function fieldsFromEntries(entries) {
    const out = {};
    for (const [k, v] of entries) if (typeof v === 'string') (out[k] ||= []).push(v);
    return out;
  }

  function fieldsFromText(text) {
    const t = String(text).trim();
    if (t.startsWith('{') || t.startsWith('[')) {
      try { return fieldsFromJson(JSON.parse(t)); } catch (_) { /* no era JSON */ }
    }
    try { return fieldsFromEntries(new URLSearchParams(t)); } catch (_) { return {}; }
  }

  function fieldsFromBody(body) {
    if (body == null) return {};
    if (body instanceof FormData || body instanceof URLSearchParams) return fieldsFromEntries(body.entries());
    if (typeof body === 'string') return fieldsFromText(body);
    return {};   // Blob, ArrayBuffer, etc.: no se lee
  }

  // Se avisa APENAS se envía: si el sistema recarga la página o pasa al ticket tras
  // vender, la respuesta llega con la página cerrada y esperarla perdía la venta.
  // Si el servidor responde con error (400 o más), se avisa el rechazo con el mismo
  // id y el background borra lo que creó. Sin respuesta (página cerrada, red) se deja.
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2);

  function report(reqId, method, url, fields) {
    if (!Object.keys(fields).length) return false;
    window.postMessage({ type: MSG, reqId, method, url: String(new URL(url, location.href)), fields }, '*');
    return true;
  }
  function reportRejected(reqId, status) {
    window.postMessage({ type: MSG_REJECTED, reqId, status }, '*');
  }

  // ── fetch ────────────────────────────────────────────────────────────────
  // El cuerpo se lee ANTES de enviar (después queda consumido).

  function readFetchBody(req, opts) {
    if (opts.body != null) return Promise.resolve(fieldsFromBody(opts.body));
    if (!(req instanceof Request)) return Promise.resolve({});
    const a = req.clone(), b = req.clone();
    return a.formData()
      .then(fd => fieldsFromEntries(fd.entries()))
      .catch(() => b.text().then(fieldsFromText))
      .catch(() => ({}));
  }

  const origFetch = window.fetch;
  window.fetch = function (...args) {
    const req    = args[0];
    const opts   = args[1] || {};
    const method = String(opts.method || (req instanceof Request ? req.method : 'GET')).toUpperCase();
    if (!METHODS.includes(method)) return origFetch.apply(this, args);

    const url   = req instanceof Request ? req.url : String(req);
    const reqId = newId();
    const sent  = readFetchBody(req, opts).then(fields => report(reqId, method, url, fields));
    const p = origFetch.apply(this, args);
    p.then(res => {
      if (res.status >= 400) sent.then(ok => { if (ok) reportRejected(reqId, res.status); });
    }, () => { /* sin respuesta: se deja */ });
    return p;
  };

  // ── XMLHttpRequest ───────────────────────────────────────────────────────

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this._stMethod = String(method || 'GET').toUpperCase();
    this._stUrl    = String(url);
    return origOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (body) {
    if (METHODS.includes(this._stMethod)) {
      const reqId = newId();
      if (report(reqId, this._stMethod, this._stUrl, fieldsFromBody(body))) {
        this.addEventListener('loadend', () => {
          if (this.status >= 400) reportRejected(reqId, this.status);   // 0 = sin respuesta: se deja
        });
      }
    }
    return origSend.call(this, body);
  };
})();
