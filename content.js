// Inyecta script en el contexto de la página para interceptar fetch/XHR
const s = document.createElement('script');
s.src = chrome.runtime.getURL('injected.js');
s.onload = () => s.remove();
(document.head || document.documentElement).prepend(s);

// Recibe datos de la venta desde injected.js y los pasa al service worker
window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  if (event.data?.type !== 'MANILLA_SALE') return;

  chrome.runtime.sendMessage({
    type: 'new_sale',
    ids: event.data.ids,
    sale_note: event.data.sale_note,
  });
});
