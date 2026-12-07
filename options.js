// Página de opciones: conecta el sistema de ventas, aprende cuál envío es la venta
// y guarda productos, tiempos, horario y mensajes en storage ('config').

const $ = (id) => document.getElementById(id);
let cfg = null;
let captures = [];
let saleSample = null;   // campos de la venta elegida (para sugerir IDs)

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// ── Guardar ──────────────────────────────────────────────────────────────────

let toastTimer = null;
async function save(patch) {
  cfg = { ...cfg, ...patch };
  await chrome.storage.local.set({ config: cfg });
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 1200);
}

function numberOr(v, def) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : def;
}

// ── 1. Sistema de ventas ─────────────────────────────────────────────────────

function normalizeOrigin(text) {
  try {
    const u = new URL(text.trim().includes('://') ? text.trim() : 'https://' + text.trim());
    if (!/^https?:$/.test(u.protocol)) return null;
    return u.origin;
  } catch (_) { return null; }
}

async function renderOrigin() {
  $('origin').value = cfg.origin;
  const st = $('origin-status');
  if (!cfg.origin) { st.innerHTML = '<span class="muted">Sin conectar.</span>'; return; }
  const ok = await chrome.permissions.contains({ origins: [cfg.origin + '/*'] });
  st.innerHTML = ok
    ? `<span class="ok">Conectado a ${esc(cfg.origin)}.</span> <span class="muted">Si la pestaña del sistema ya estaba abierta, recárgala.</span>`
    : `<span class="warn">Falta el permiso de Chrome para ${esc(cfg.origin)}: pulsa Conectar.</span>`;
}

$('btn-connect').addEventListener('click', async () => {
  const origin = normalizeOrigin($('origin').value);
  if (!origin) { $('origin-status').innerHTML = '<span class="warn">Dirección no válida.</span>'; return; }
  // permissions.request debe ir directo en el clic (gesto del usuario).
  const granted = await chrome.permissions.request({ origins: [origin + '/*'] });
  if (!granted) { $('origin-status').innerHTML = '<span class="warn">Chrome no dio el permiso.</span>'; return; }
  if (cfg.origin && cfg.origin !== origin) {
    chrome.permissions.remove({ origins: [cfg.origin + '/*'] }).catch(() => {});
  }
  await save({ origin });
  renderOrigin();
});

// ── 2. Detectar la venta ─────────────────────────────────────────────────────

function renderLearn() {
  const b = $('btn-learn');
  b.classList.toggle('on', !!cfg.learning);
  b.textContent = cfg.learning ? '■ Aprendiendo… (pulsa para parar)' : '● Aprender venta';
}

$('btn-learn').addEventListener('click', async () => {
  await save({ learning: !cfg.learning });
  renderLearn();
});

$('btn-clear-captures').addEventListener('click', () => chrome.storage.local.set({ captures: [] }));

function isChosen(c) {
  return cfg.salePath && c.path.replace(/\/+$/, '') === cfg.salePath.replace(/\/+$/, '') && c.method === cfg.saleMethod;
}

function renderCaptures() {
  const box = $('captures');
  if (!captures.length) {
    box.innerHTML = cfg.learning
      ? '<p class="help" style="margin-top:10px;">Esperando… haz una venta en tu sistema.</p>'
      : '';
    return;
  }
  box.innerHTML = captures.map((c, i) => {
    const keys = Object.keys(c.fields);
    const rows = keys.map(k => `<tr><td><code>${esc(k)}</code></td><td>${esc(c.fields[k].join(', '))}</td></tr>`).join('');
    const time = new Date(c.at).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return `
      <div class="cap${isChosen(c) ? ' chosen' : ''}">
        <div class="cap-head">
          <span class="badge">${esc(c.method)}</span>
          <code title="${esc(c.path)}">${esc(c.path)}</code>
          <span class="muted" style="font-size:12px;">${time} · ${keys.length} campos</span>
          <button class="pick" data-i="${i}">${isChosen(c) ? '✓ Es la venta' : 'Esta es la venta'}</button>
        </div>
        <details><summary class="muted" style="font-size:12px;cursor:pointer;margin-top:6px;">Ver campos</summary>
          <table>${rows}</table></details>
      </div>`;
  }).join('');
}

$('captures').addEventListener('click', async (e) => {
  const btn = e.target.closest('.pick');
  if (!btn) return;
  const c = captures[Number(btn.dataset.i)];
  if (!c) return;
  saleSample = c.fields;
  await chrome.storage.local.set({ saleSample });
  await save({
    salePath:   c.path,
    saleMethod: c.method,
    idsField:   guessIdsField(c.fields)  || cfg.idsField,
    nameField:  guessNameField(c.fields) || cfg.nameField,
    learning:   false,
  });
  renderAll();
});

// Adivina el campo de IDs: nombre con "id"/"product"/"item", valores con forma
// de ID (UUID, números, códigos), mejor si hay varios.
const ID_LIKE = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{1,12}|[A-Za-z0-9_-]{6,40})$/i;
function guessIdsField(fields) {
  let best = null, bestScore = 0;
  for (const [k, vals] of Object.entries(fields)) {
    let s = 0;
    if (/(^|[^a-z])ids?([^a-z]|$)|_id|id$/i.test(k)) s += 2;
    if (/product|producto|item|art[ií]culo|sku/i.test(k)) s += 2;
    if (vals.length && vals.every(v => ID_LIKE.test(v))) s += 2; else s -= 3;
    if (vals.length > 1 || k.includes('[]')) s += 1;
    if (/token|csrf|_method|session/i.test(k)) s -= 10;
    if (s > bestScore) { best = k; bestScore = s; }
  }
  return best;
}

// Adivina el campo del nombre: nota/nombre/cliente, con letras, un solo valor.
function guessNameField(fields) {
  let best = null, bestScore = 0;
  for (const [k, vals] of Object.entries(fields)) {
    let s = 0;
    if (/note|nota|name|nombre|client|cliente|customer|obs|coment|comment|famil/i.test(k)) s += 3;
    if (vals.length === 1 && /[a-záéíóúñ]/i.test(vals[0]) && !ID_LIKE.test(vals[0])) s += 1;
    if (/token|csrf|_method|email|mail|phone|tel/i.test(k)) s -= 10;
    if (s > bestScore) { best = k; bestScore = s; }
  }
  return best;
}

function renderDetection() {
  $('salePath').value   = cfg.salePath;
  $('saleMethod').value = cfg.saleMethod;
  $('idsField').value   = cfg.idsField;
  $('nameField').value  = cfg.nameField;
  const keys = saleSample ? Object.keys(saleSample) : [];
  $('field-list').innerHTML = keys.map(k => `<option value="${esc(k)}">`).join('');
}

for (const id of ['salePath', 'idsField', 'nameField']) {
  $(id).addEventListener('change', () => save({ [id]: $(id).value.trim() }).then(renderAll));
}
$('saleMethod').addEventListener('change', () => save({ saleMethod: $('saleMethod').value }).then(renderAll));

// ── 3. Productos ─────────────────────────────────────────────────────────────

function renderProducts() {
  $('products').innerHTML = cfg.products.map((p, i) => `
    <tr>
      <td><input type="text" data-i="${i}" data-k="id" value="${esc(p.id)}" placeholder="ID tal como lo envía el sistema"></td>
      <td><input type="text" data-i="${i}" data-k="label" value="${esc(p.label || '')}" placeholder="Ej: Manilla 1 hora"></td>
      <td class="min"><input type="number" data-i="${i}" data-k="minutes" value="${esc(p.minutes)}" min="1" max="1440"></td>
      <td><button class="ghost del" data-i="${i}" title="Quitar">✕</button></td>
    </tr>`).join('') || '<tr><td colspan="4" class="muted" style="font-size:13px;">Sin productos todavía.</td></tr>';

  // IDs vistos en la venta elegida que aún no están en la tabla
  const seen = saleSample && cfg.idsField ? [...new Set(saleSample[cfg.idsField] || [])] : [];
  const missing = seen.filter(id => !cfg.products.some(p => String(p.id) === id));
  $('seen-ids').innerHTML = missing.length
    ? `<p class="help" style="margin:12px 0 0;">IDs que vinieron en la venta de prueba (clic para agregar):</p>
       <div class="chips">${missing.map(id => `<button class="chip" data-id="${esc(id)}">+ ${esc(id)}</button>`).join('')}</div>`
    : '';
}

$('products').addEventListener('change', (e) => {
  const el = e.target.closest('input');
  if (!el) return;
  const products = cfg.products.map(p => ({ ...p }));
  const p = products[Number(el.dataset.i)];
  if (!p) return;
  p[el.dataset.k] = el.dataset.k === 'minutes' ? numberOr(el.value, 60) : el.value.trim();
  save({ products }).then(renderProducts);
});

$('products').addEventListener('click', (e) => {
  const b = e.target.closest('.del');
  if (!b) return;
  const products = cfg.products.filter((_, i) => i !== Number(b.dataset.i));
  save({ products }).then(renderProducts);
});

$('btn-add-product').addEventListener('click', () => {
  save({ products: [...cfg.products, { id: '', label: '', minutes: 60 }] }).then(renderProducts);
});

$('seen-ids').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  save({ products: [...cfg.products, { id: b.dataset.id, label: '', minutes: 60 }] }).then(renderProducts);
});

// ── 4–6. Tiempos, horario, mensajes ──────────────────────────────────────────

function renderSettings() {
  $('startOffsetMin').value = cfg.startOffsetMin;
  $('warnBeforeMin').value  = cfg.warnBeforeMin;
  $('extendMin').value      = cfg.extendMin;
  $('closingEnabled').checked = cfg.closing.enabled;
  $('lateStart').value = cfg.closing.lateStart;
  $('lastSale').value  = cfg.closing.lastSale;
  $('close').value     = cfg.closing.close;
  for (const t of ['lateStart', 'lastSale', 'close']) $(t).disabled = !cfg.closing.enabled;
  $('msg-warn').value          = cfg.messages.warn;
  $('msg-expire').value        = cfg.messages.expire;
  $('msg-expireClosing').value = cfg.messages.expireClosing;
}

for (const [id, def] of [['startOffsetMin', 5], ['warnBeforeMin', 10], ['extendMin', 60]]) {
  $(id).addEventListener('change', () => save({ [id]: numberOr($(id).value, def) }).then(renderSettings));
}

function saveClosing() {
  save({ closing: {
    enabled:   $('closingEnabled').checked,
    lateStart: $('lateStart').value || DEFAULT_CONFIG.closing.lateStart,
    lastSale:  $('lastSale').value  || DEFAULT_CONFIG.closing.lastSale,
    close:     $('close').value     || DEFAULT_CONFIG.closing.close,
  } }).then(renderSettings);
}
for (const id of ['closingEnabled', 'lateStart', 'lastSale', 'close']) $(id).addEventListener('change', saveClosing);

for (const k of ['warn', 'expire', 'expireClosing']) {
  $('msg-' + k).addEventListener('change', () => {
    const v = $('msg-' + k).value.trim() || DEFAULT_CONFIG.messages[k];
    save({ messages: { ...cfg.messages, [k]: v } }).then(renderSettings);
  });
}

document.querySelectorAll('.test-msg').forEach(b => b.addEventListener('click', () => {
  const text = fillMessage($(b.dataset.for).value, { nombre: 'familia García', min: cfg.warnBeforeMin });
  chrome.runtime.sendMessage({ type: 'announce', text });
}));

// ── Carga ────────────────────────────────────────────────────────────────────

function renderAll() {
  renderOrigin();
  renderLearn();
  renderCaptures();
  renderDetection();
  renderProducts();
  renderSettings();
}

chrome.storage.onChanged.addListener((c) => {
  if (c.captures) { captures = c.captures.newValue || []; renderCaptures(); }
});

(async () => {
  cfg = await loadConfig();
  ({ captures = [], saleSample = null } = await chrome.storage.local.get(['captures', 'saleSample']));
  renderAll();
})();
