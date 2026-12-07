// Panel lateral de Sales Timer. Usa la configuración del negocio (config.js).
// render() re-arma la lista solo cuando cambian los datos; tick() actualiza cada
// segundo únicamente los textos de las cuentas regresivas. Los clics se atienden
// con un solo listener por zona, así ninguno se pierde durante un re-render.

const $ = (id) => document.getElementById(id);
const listEl = $('list');

let cfg = DEFAULT_CONFIG;          // se carga al iniciar y al cambiar en Opciones

let timers = {};
let voiceQueue = [];
let nowSpeaking = null;
let paused = false;
let templates = [];
let query = '';

const send = (msg) => chrome.runtime.sendMessage(msg);

// Pasada la hora de última venta (si hay horario de cierre) no se extiende.
const canAddNow = () => !(cfg.closing.enabled && Date.now() >= todayAtStr(cfg.closing.lastSale));

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
const norm = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const hhmm = (t) => new Date(t).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
const durLabel = (m) => (m % 60 === 0 ? `${m / 60}h` : `${m}min`);
const icon = (id) => `<svg><use href="#i-${id}"/></svg>`;

function fmtMs(ms) {
  if (ms <= 0) return '00:00';
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}
function agoText(ms) {
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'recién';
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  return `hace ${h} h ${min % 60} min`;
}
function stateOf(t, now) {
  const rem = t.endTime - now;
  return t.expired || rem <= 0 ? 'expired' : rem <= cfg.warnBeforeMin * 60000 ? 'warning' : 'ok';
}
function timeText(t, state, now) {
  return state === 'expired' ? agoText(now - t.endTime) : fmtMs(t.endTime - now);
}

// ── Render ───────────────────────────────────────────────────────────────────

let renderedCanAdd = null;

function rowHtml(t, state, now, canAdd) {
  const sub = state === 'expired' ? `venció ${hhmm(t.endTime)}` : `vence ${hhmm(t.endTime)}`;
  const hidden = query && !norm(t.family).includes(query) ? ' hidden' : '';
  return `
    <div class="row ${state}${hidden}" data-id="${esc(t.id)}" data-state="${state}">
      <div class="info">
        <div class="nm"><span class="n">${esc(t.family)}</span><span class="badge">${durLabel(t.duration)}</span></div>
        <div class="sub">${sub}</div>
      </div>
      <div class="cd">${timeText(t, state, now)}</div>
      ${canAdd ? `<button class="add" data-id="${esc(t.id)}" title="Sumar ${durLabel(cfg.extendMin)} desde que vence">+${durLabel(cfg.extendMin)}</button>` : ''}
      <button class="more" data-id="${esc(t.id)}" title="Más opciones">${icon('more')}</button>
    </div>`;
}

function render() {
  const now = Date.now();
  const canAdd = canAddNow();
  renderedCanAdd = canAdd;
  const all = Object.values(timers);
  const active  = all.filter(t => stateOf(t, now) !== 'expired').sort((a, b) => a.endTime - b.endTime);
  const expired = all.filter(t => stateOf(t, now) === 'expired').sort((a, b) => b.endTime - a.endTime);

  $('count').textContent = all.length
    ? `${active.length} activo${active.length !== 1 ? 's' : ''} · ${expired.length} vencido${expired.length !== 1 ? 's' : ''}`
    : 'Sin tiempos en juego';

  const holdPill = paused
    ? `<button class="pill hold">${icon('play')}Reanudar${voiceQueue.length ? ` (${voiceQueue.length})` : ''}</button>`
    : `<button class="pill hold">${icon('pause')}Pausar avisos</button>`;

  let html = `<div class="sec">Activos${holdPill}</div>`;
  html += active.length
    ? active.map(t => rowHtml(t, stateOf(t, now), now, canAdd)).join('')
    : `<div class="empty"><b>Sin tiempos activos</b>Cuando se venda una manilla aparece aquí.</div>`;
  if (expired.length) {
    html += `<div class="sec">Vencidos<button class="pill clear">Limpiar</button></div>`;
    html += expired.map(t => rowHtml(t, 'expired', now, canAdd)).join('');
  }
  listEl.innerHTML = html;
}

// Lo que suena arriba; debajo, la cola como lista desplegable (se recuerda si
// estaba abierta). Cada ítem: posición, tipo, texto y ✕ para quitarlo.
let queueOpen = localStorage.getItem('queueOpen') !== '0';

function kindOf(it) {
  if (it.sound)    return ['cancion', 'Canción'];
  if (it.priority) return ['anuncio', 'Anuncio'];
  return ['aviso', 'Aviso'];
}

function renderVoice() {
  const box = $('voice');
  const q = voiceQueue.length;
  if (!nowSpeaking && !q) { box.innerHTML = ''; return; }
  let html = `<div class="vcard${queueOpen ? ' open' : ''}"><div class="voice">`;
  html += nowSpeaking
    ? `<span class="pulse"></span><span class="t"><b>Sonando:</b> ${esc(nowSpeaking.text)}</span>
       <button class="ib" id="btn-stop" title="Detener y pasar al siguiente">${icon('stop')}</button>`
    : `<span class="t idle">${paused ? 'Avisos en pausa' : 'Preparando el siguiente…'}</span>`;
  html += '</div>';
  if (q) {
    html += `<button class="vhead" id="btn-queue"><span class="lbl">Cola de avisos</span><span class="num">${q}</span>${icon('expand')}</button>`;
    html += '<ol class="vlist">' + voiceQueue.map((it, i) => {
      const [k, label] = kindOf(it);
      return `<li><span class="pos">${i + 1}</span><span class="kind ${k}">${label}</span>
        <span class="t" title="${esc(it.text)}">${esc(it.text)}</span>
        <button data-id="${esc(it.id)}" title="Quitar de la cola">${icon('close')}</button></li>`;
    }).join('') + '</ol>';
  }
  box.innerHTML = html + '</div>';
}

function renderHold() {
  document.body.classList.toggle('paused', paused);
  $('btn-hold-top').title = paused ? 'Reanudar avisos' : 'Pausar avisos';
  $('btn-hold-top').innerHTML = icon(paused ? 'play' : 'pause');
}

// Cada segundo: solo textos. Si cambia un estado o la hora límite, re-arma.
function tick() {
  const now = Date.now();
  if (canAddNow() !== renderedCanAdd) { render(); return; }
  for (const row of listEl.querySelectorAll('.row[data-id]')) {
    const t = timers[row.dataset.id];
    if (!t) continue;
    const state = stateOf(t, now);
    if (state !== row.dataset.state) { render(); return; }
    row.querySelector('.cd').textContent = timeText(t, state, now);
  }
}

// ── Lista: un solo listener ──────────────────────────────────────────────────

listEl.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  if (btn.classList.contains('add'))  send({ type: 'add_hour', id: btn.dataset.id });
  if (btn.classList.contains('more')) openMenu(btn);
  if (btn.classList.contains('hold')) toggleHold();
  if (btn.classList.contains('clear')) send({ type: 'clear_expired' });
});

$('voice').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  if (btn.id === 'btn-stop')  send({ type: 'stop_current' });
  if (btn.id === 'btn-queue') {
    queueOpen = !queueOpen;
    localStorage.setItem('queueOpen', queueOpen ? '1' : '0');
    btn.closest('.vcard').classList.toggle('open', queueOpen);
  }
  if (btn.dataset.id)         send({ type: 'dequeue', id: btn.dataset.id });
});

$('search').addEventListener('input', () => { query = norm($('search').value.trim()); render(); });

// ── Pausa ────────────────────────────────────────────────────────────────────

function toggleHold() {
  chrome.runtime.sendMessage({ type: 'toggle_queue' }, (st) => { if (st) { paused = st.paused; renderHold(); render(); renderVoice(); } });
}
$('btn-hold-top').addEventListener('click', toggleHold);

// ── Menú ⋮ de cada fila ──────────────────────────────────────────────────────

const menu = $('row-menu');
let menuId = null;

function openMenu(btn) {
  menuId = btn.dataset.id;
  const t = timers[menuId];
  menu.querySelector('[data-act=reannounce]').hidden = !t;
  menu.hidden = false;
  const r = btn.getBoundingClientRect(), mh = menu.offsetHeight, mw = menu.offsetWidth;
  const top = r.bottom + mh + 8 > innerHeight ? r.top - mh - 4 : r.bottom + 4;
  menu.style.top = `${Math.max(8, top)}px`;
  menu.style.left = `${Math.max(8, r.right - mw)}px`;
}
function closeMenu() { menu.hidden = true; menuId = null; }
document.addEventListener('click', (e) => {
  if (!menu.hidden && !menu.contains(e.target) && !e.target.closest('.more')) closeMenu();
});

menu.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !menuId) return;
  const id = menuId, t = timers[id];
  closeMenu();
  if (!t) return;
  if (b.dataset.act === 'rename')     openRename(id);
  if (b.dataset.act === 'reannounce') send({ type: 'reannounce', id });
  if (b.dataset.act === 'delete')     deleteWithUndo(t);
});

// ── Borrar con "Deshacer" ────────────────────────────────────────────────────

let undoTimer = null, lastDeleted = null;
function showToast(text, { undo = false, ms = 6000 } = {}) {
  $('toast-text').textContent = text;
  $('toast').classList.toggle('notice', !undo);
  $('toast').hidden = false;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => { $('toast').hidden = true; lastDeleted = null; }, ms);
}
function deleteWithUndo(t) {
  lastDeleted = { ...t };
  send({ type: 'delete_timer', id: t.id });
  showToast(`Se borró “${t.family}”`, { undo: true });
}
$('toast-undo').addEventListener('click', () => {
  if (lastDeleted) send({ type: 'restore_timer', timer: lastDeleted });
  lastDeleted = null;
  $('toast').hidden = true;
});

// ── Hojas ────────────────────────────────────────────────────────────────────

function openSheet(name) {
  closeMenu();
  $('toast').hidden = true;
  document.querySelectorAll('.sheet.on').forEach(s => s.classList.remove('on'));
  $(`sheet-${name}`).classList.add('on');
  $('scrim').classList.add('on');
  const first = $(`sheet-${name}`).querySelector('input, select');
  if (first) setTimeout(() => first.focus(), 230);
}
function closeSheets() {
  document.querySelectorAll('.sheet.on').forEach(s => s.classList.remove('on'));
  $('scrim').classList.remove('on');
}
$('scrim').addEventListener('click', closeSheets);
document.querySelectorAll('.sheet-close').forEach(b => b.addEventListener('click', closeSheets));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeSheets(); closeMenu(); } });
document.querySelectorAll('[data-sheet]').forEach(b => b.addEventListener('click', () => openSheet(b.dataset.sheet)));
$('btn-settings').addEventListener('click', () => openSheet('settings'));

// Editar nombre
let renameId = null;
function openRename(id) {
  renameId = id;
  $('rename-input').value = timers[id].family;
  openSheet('rename');
  setTimeout(() => $('rename-input').select(), 240);
}
function saveRename() {
  const family = $('rename-input').value.trim();
  if (renameId && family) send({ type: 'rename_timer', id: renameId, family });
  closeSheets();
}
$('btn-rename').addEventListener('click', saveRename);
$('rename-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveRename(); });

// Agregar manual: un botón por cada duración de tus productos.
function renderManualButtons() {
  const mins = [...new Set(cfg.products.map(p => Number(p.minutes)).filter(m => m > 0))].sort((a, b) => a - b);
  $('man-btns').innerHTML = mins.length
    ? mins.map(m => `<button class="btn primary man-add" data-min="${m}">+${durLabel(m)}</button>`).join('')
    : '<p class="hint small">Agrega tus productos con tiempo en la configuración del negocio.</p>';
}
$('man-btns').addEventListener('click', (e) => {
  const b = e.target.closest('.man-add'); if (!b) return;
  send({ type: 'add_manual', family: $('man-name').value.trim(), duration: Number(b.dataset.min), time: $('man-time').value });
  $('man-name').value = '';
  $('man-time').value = '';
  closeSheets();
});

// Configuración del negocio (página de Opciones)
const openOptions = () => chrome.runtime.openOptionsPage();
$('btn-options').addEventListener('click', openOptions);
$('setup-link').addEventListener('click', openOptions);
function renderSetup() {
  document.body.classList.toggle('unconfigured', !cfg.origin || !cfg.salePath || !cfg.products.length);
}

// Ajustes: velocidad de la voz (la voz es fija: Google, mujer latina).
let voice = { rate: 1 };
const testText = () => fillMessage(cfg.messages.warn, { nombre: 'familia García', min: cfg.warnBeforeMin });

function renderVoices() {
  document.querySelectorAll('#rate-seg button').forEach(b => b.classList.toggle('on', Number(b.dataset.v) === Number(voice.rate)));
}
function saveVoice() { chrome.storage.local.set({ voice: { rate: voice.rate } }); renderVoices(); }

// ── Sonidos propios (canción de cumpleaños y "Llamar") ──
// Los de fábrica son opcionales (sounds/cumpleanos.mp3, sounds/pitido.mp3).
const SOUND_FILE = { cumple: 'sounds/cumpleanos.mp3', beep: 'sounds/pitido.mp3' };
const hasDefault = { cumple: false, beep: false };
const SOUND_DEFAULT = (key) => hasDefault[key]
  ? (key === 'cumple' ? 'El de la carpeta sounds/ (cumpleanos.mp3)' : 'El de la carpeta sounds/ (pitido.mp3)')
  : 'Sin sonido: sube un MP3';
const MAX_SOUND_MB = 20;
let customSounds = {}, sndKey = null;

function renderSounds() {
  document.querySelectorAll('.snd').forEach(row => {
    const own = customSounds[row.dataset.key];
    row.querySelector('.snd-name').textContent = own ? `${own.name} · ${fmtMs(own.duration * 1000)}` : SOUND_DEFAULT(row.dataset.key);
    row.querySelector('.snd-reset').hidden = !own;
    row.querySelector('.snd-play').hidden = !own && !hasDefault[row.dataset.key];
  });
  // Botones Cumple / Llamar de la barra: solo si hay sonido (propio o en sounds/).
  $('btn-snd-cumple').hidden = !customSounds.cumple && !hasDefault.cumple;
  $('btn-snd-beep').hidden   = !customSounds.beep   && !hasDefault.beep;
  document.querySelector('.foot').style.setProperty('--cols', document.querySelectorAll('.foot .qa:not([hidden])').length);
}
function sndStatus(text, err) { const st = $('snd-status'); st.className = 'status' + (err ? ' err' : ''); st.textContent = text; clearTimeout(st._t); st._t = setTimeout(() => { st.textContent = ''; }, 4000); }

document.querySelectorAll('.snd').forEach(row => {
  const key = row.dataset.key;
  row.querySelector('.snd-change').addEventListener('click', () => { sndKey = key; $('snd-file').value = ''; $('snd-file').click(); });
  row.querySelector('.snd-play').addEventListener('click', () => key === 'cumple' ? $('btn-snd-cumple').click() : $('btn-snd-beep').click());
  row.querySelector('.snd-reset').addEventListener('click', async () => {
    await SoundsDB.remove(key);
    delete customSounds[key];
    await chrome.storage.local.set({ customSounds });
    sndStatus(hasDefault[key] ? 'Vuelve el sonido de sounds/' : 'Sonido quitado');
  });
});

$('snd-file').addEventListener('change', async () => {
  const file = $('snd-file').files[0];
  if (!file || !sndKey) return;
  if (file.size > MAX_SOUND_MB * 1024 * 1024) { sndStatus(`El archivo pasa de ${MAX_SOUND_MB} MB`, true); return; }
  // Comprueba que Chrome lo puede reproducir y mide la duración.
  const url = URL.createObjectURL(file);
  const duration = await new Promise((resolve) => {
    const a = new Audio();
    a.preload = 'metadata';
    a.onloadedmetadata = () => resolve(isFinite(a.duration) ? a.duration : 0);
    a.onerror = () => resolve(-1);
    a.src = url;
  });
  URL.revokeObjectURL(url);
  if (duration < 0) { sndStatus('Ese archivo no se puede reproducir (usa MP3)', true); return; }
  await SoundsDB.put(sndKey, file);
  customSounds = { ...customSounds, [sndKey]: { name: file.name, duration: Math.round(duration) } };
  await chrome.storage.local.set({ customSounds });
  sndStatus('✓ Sonido cambiado');
});

$('rate-seg').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  voice = { ...voice, rate: Number(b.dataset.v) }; saveVoice();
});
$('btn-test-voice').addEventListener('click', () => send({ type: 'announce', text: testText() }));

function renderTheme() {
  const mode = localStorage.getItem('theme') || 'light';
  document.querySelectorAll('#theme-seg button').forEach(b => b.classList.toggle('on', b.dataset.v === mode));
}
$('theme-seg').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  localStorage.setItem('theme', b.dataset.v);
  window.applyTheme(); renderTheme();
});
$('about-version').textContent = `Versión ${chrome.runtime.getManifest().version}`;

// Sonidos
// Pulsar varias veces no repite: el background ignora lo que ya suena o está en cola.
$('btn-snd-cumple').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'play_sound', label: '🎂 Cumpleaños', sound: 'sounds/cumpleanos.mp3' }, (r) => {
    if (r && !r.added) showToast(r.position ? `El cumpleaños ya está en cola (n.º ${r.position})` : 'El cumpleaños ya está sonando', { ms: 2500 });
  });
});
$('btn-snd-beep').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'play_beep', sound: 'sounds/pitido.mp3' }, (r) => {
    if (r && !r.added) showToast('El pitido ya está sonando', { ms: 2000 });
  });
});

// ── Plantillas de anuncios ───────────────────────────────────────────────────
// Frases con un hueco "{}" donde va el nombre del cliente, niño o familia.

const tplSelect = $('tpl-select'), tplName = $('tpl-name');

function renderTemplates() {
  tplSelect.innerHTML = templates.length
    ? templates.map((t, i) => `<option value="${i}">${esc(t)}</option>`).join('')
    : '<option value="">— Sin plantillas: crea una abajo —</option>';
  $('tpl-list').innerHTML = templates.map((t, i) =>
    `<li><span title="${esc(t)}">${esc(t)}</span><button data-i="${i}" title="Borrar">${icon('delete')}</button></li>`).join('');
}
$('tpl-list').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  templates.splice(Number(b.dataset.i), 1);
  await chrome.storage.local.set({ templates });
});
$('btn-add-tpl').addEventListener('click', async () => {
  const text = $('tpl-new').value.trim();
  if (!text) return;
  templates.push(text);
  await chrome.storage.local.set({ templates });
  $('tpl-new').value = '';
});
$('btn-announce').addEventListener('click', async () => {
  const tpl = templates[Number(tplSelect.value)];
  if (!tpl) { document.querySelector('.tpl-manage').open = true; $('tpl-new').focus(); return; }
  const name = tplName.value.trim();
  if (tpl.includes('{}') && !name) {          // evita "Feliz cumpleaños , …"
    tplName.classList.add('error');
    tplName.focus();
    setTimeout(() => tplName.classList.remove('error'), 1500);
    return;
  }
  const st = $('announce-status');           // sin bloqueo: cada clic cuenta
  const text = tpl.includes('{}') ? tpl.replace(/\{\}/g, name) : tpl;
  chrome.runtime.sendMessage({ type: 'announce', text }, (r) => {
    if (!r) return;
    st.classList.toggle('warn', !r.added);
    st.textContent = r.added
      ? (r.position === 1 && !nowSpeaking ? '✓ Sonando ahora' : `✓ En cola (n.º ${r.position})`)
      : (r.position ? `Ya está en cola (n.º ${r.position}): no se repite` : 'Ya está sonando: no se repite');
    clearTimeout(st._t);
    st._t = setTimeout(() => { st.textContent = ''; }, 3000);
  });
  if (name) await chrome.storage.local.set({ lastAnnounceName: name });
});
tplName.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btn-announce').click(); });

// ── Datos ────────────────────────────────────────────────────────────────────

chrome.storage.onChanged.addListener((c) => {
  if (c.config) loadConfig().then(x => { cfg = x; renderSetup(); renderManualButtons(); render(); });
  if (c.timers) timers = c.timers.newValue || {};
  if (c.speechQueue) voiceQueue = c.speechQueue.newValue || [];
  if (c.nowSpeaking) nowSpeaking = c.nowSpeaking.newValue || null;
  if (c.queuePaused) { paused = !!c.queuePaused.newValue; renderHold(); }
  if (c.templates) { templates = c.templates.newValue || []; renderTemplates(); }
  if (c.voice) { voice = { rate: Number((c.voice.newValue || {}).rate) || 1 }; renderVoices(); }
  if (c.customSounds) { customSounds = c.customSounds.newValue || {}; renderSounds(); }
  if (c.timers || c.queuePaused || c.speechQueue) render();
  if (c.speechQueue || c.nowSpeaking || c.queuePaused) renderVoice();
});

(async () => {
  cfg = await loadConfig();
  await Promise.all(Object.entries(SOUND_FILE).map(async ([key, path]) => {
    try { hasDefault[key] = (await fetch(chrome.runtime.getURL(path), { method: 'HEAD' })).ok; } catch (_) {}
  }));
  const d = await chrome.storage.local.get(['timers', 'speechQueue', 'nowSpeaking', 'queuePaused', 'templates', 'lastAnnounceName', 'voice', 'customSounds']);
  customSounds = d.customSounds || {};
  voice = { rate: Number((d.voice || {}).rate) || 1 };
  timers = d.timers || {};
  voiceQueue = d.speechQueue || [];
  nowSpeaking = d.nowSpeaking || null;
  paused = !!d.queuePaused;
  templates = d.templates || [];
  if (d.lastAnnounceName) tplName.value = d.lastAnnounceName;
  renderHold(); render(); renderVoice(); renderTemplates(); renderVoices(); renderTheme(); renderSounds();
  renderSetup(); renderManualButtons();
  setInterval(tick, 1000);
})();
