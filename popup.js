const listEl  = document.getElementById('list');
const countEl = document.getElementById('count');

let timers = {};
let voiceQueue = [];   // anuncios/avisos pendientes (storage 'speechQueue')
let nowSpeaking = null; // ítem que suena ahora (storage 'nowSpeaking')
let editingId = null;   // id del timer cuyo nombre se está editando (pausa el re-render)
let cfg = DEFAULT_CONFIG; // configuración del negocio (Opciones)

// ── Carga inicial ────────────────────────────────────────────────────────────

async function load() {
  const data = await chrome.storage.local.get('timers');
  timers = data.timers || {};
  render();
}

function fmtMin(min) {
  return min % 60 === 0 ? `${min / 60}h` : `${min}min`;
}

// ── Render ───────────────────────────────────────────────────────────────────
// render() re-arma la lista solo cuando cambian los datos. Cada segundo, tick()
// actualiza únicamente los textos de la cuenta regresiva: así un clic en ✕ / +1h
// nunca cae justo mientras se reemplaza la lista (antes se perdía a veces).

const canAddNow = () => !(cfg.closing.enabled && Date.now() >= todayAtStr(cfg.closing.lastSale));
let renderedCanAdd = null;

function timerState(t, now) {
  const remaining = t.endTime - now;
  return t.expired || remaining <= 0 ? 'expired'
       : remaining <= cfg.warnBeforeMin * 60000 ? 'warning'
       : 'ok';
}

function render() {
  if (editingId) return;   // no re-pintar mientras se edita un nombre (preserva el <input>)
  const now     = Date.now();
  const canAdd  = canAddNow();
  renderedCanAdd = canAdd;
  const entries = Object.values(timers).sort((a, b) => a.endTime - b.endTime);

  const active = entries.filter(t => !t.expired).length;
  countEl.textContent = entries.length
    ? `${active} activo${active !== 1 ? 's' : ''} / ${entries.length} total`
    : '';

  // Filas de voz (lo que suena + anuncios/avisos en cola) van arriba de la lista.
  const voiceRows = [];
  if (nowSpeaking) voiceRows.push(voiceCard(nowSpeaking, true));
  for (const it of voiceQueue) voiceRows.push(voiceCard(it, false));

  const timerRows = entries.map(t => {
    const state     = timerState(t, now);
    const display   = state === 'expired' ? 'VENCIDO' : fmtMs(t.endTime - now);
    const endStr    = new Date(t.endTime).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
    const startStr  = new Date(t.startTime).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
    const durLabel  = fmtMin(t.duration);

    return `
      <div class="timer ${state}" data-id="${esc(t.id)}" data-state="${state}">
        <div class="timer-info">
          <div class="timer-top">
            <span class="timer-family">${esc(t.family)}</span>
            <span class="badge">${durLabel}</span>
          </div>
          <div class="timer-countdown">${display}</div>
          <div class="timer-detail">${startStr} → ${endStr}</div>
        </div>
        <button class="btn-edit" data-id="${esc(t.id)}" title="Editar nombre">✏️</button>
        ${canAdd ? `<button class="btn-add" data-id="${esc(t.id)}" title="Extender ${fmtMin(cfg.extendMin)}">+${fmtMin(cfg.extendMin)}</button>` : ''}
        <button class="btn-del" data-id="${esc(t.id)}" title="Eliminar">✕</button>
      </div>`;
  });

  if (voiceRows.length === 0 && timerRows.length === 0) {
    listEl.innerHTML = '<p class="empty">Sin temporizadores activos</p>';
    return;
  }

  listEl.innerHTML = voiceRows.join('') + timerRows.join('');
}

// Cada segundo: solo textos. Si un temporizador cambia de estado (ok → aviso →
// vencido) o pasa la hora límite de +1h, ahí sí re-arma la lista.
function tick() {
  const now = Date.now();
  if (!editingId && canAddNow() !== renderedCanAdd) { render(); return; }
  for (const row of listEl.querySelectorAll('.timer[data-id]')) {
    const t = timers[row.dataset.id];
    if (!t) continue;
    const state = timerState(t, now);
    if (state !== row.dataset.state) {
      if (!editingId) { render(); return; }
      continue;
    }
    if (state !== 'expired') row.querySelector('.timer-countdown').textContent = fmtMs(t.endTime - now);
  }
}

// Un solo listener para todos los botones de la lista (sobrevive a los re-render).
listEl.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn || !listEl.contains(btn)) return;
  const id = btn.dataset.id;
  if (btn.classList.contains('btn-add'))  addHour(id);
  if (btn.classList.contains('btn-del'))  deleteTimer(id);
  if (btn.classList.contains('btn-edit')) startEdit(id);
  if (btn.classList.contains('vq-del'))   chrome.runtime.sendMessage({ type: 'dequeue', id });
  if (btn.classList.contains('vq-stop'))  chrome.runtime.sendMessage({ type: 'stop_current' });
});

// Fila de un ítem de voz dentro de la lista principal.
function voiceCard(item, isNow) {
  return `
    <div class="timer voice${isNow ? ' speaking' : ''}">
      <div class="timer-info">
        <div class="timer-top">
          <span class="timer-family">🔊 ${esc(item.text)}</span>
          <span class="badge">${isNow ? 'sonando' : 'en cola'}</span>
        </div>
      </div>
      ${isNow
        ? `<button class="vq-stop" title="Detener">⏹</button>`
        : `<button class="vq-del" data-id="${esc(item.id)}" title="Quitar de la cola">✕</button>`}
    </div>`;
}

function fmtMs(ms) {
  if (ms <= 0) return '00:00';
  const s   = Math.floor(ms / 1000);
  const h   = Math.floor(s / 3600);
  const m   = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const p   = n => String(n).padStart(2, '0');
  return h > 0 ? `${p(h)}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}

function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ── Acciones ─────────────────────────────────────────────────────────────────

async function deleteTimer(id) {
  await chrome.runtime.sendMessage({ type: 'delete_timer', id });
  delete timers[id];
  render();
}

async function addHour(id) {
  await chrome.runtime.sendMessage({ type: 'add_hour', id });
}

// Edita en línea el nombre (familia) de un temporizador ya registrado. Reemplaza
// el texto por un <input>; Enter guarda, Escape cancela, y al perder foco guarda.
// Mientras editingId esté seteado, render() no se ejecuta (no destruye el input).
function startEdit(id) {
  if (editingId) return;
  const row      = [...listEl.querySelectorAll('.timer[data-id]')].find(r => r.dataset.id === id);
  const familyEl = row && row.querySelector('.timer-family');
  if (!familyEl || !timers[id]) return;

  editingId = id;
  const input = document.createElement('input');
  input.className = 'edit-name';
  input.value     = timers[id].family;
  input.maxLength = 60;
  familyEl.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  const commit = async () => {
    if (done) return;
    done = true;
    const family = input.value.trim() || 'familia';
    editingId = null;
    await chrome.runtime.sendMessage({ type: 'rename_timer', id, family });
    if (timers[id]) timers[id].family = family;
    render();
  };
  const cancel = () => {
    if (done) return;
    done = true;
    editingId = null;
    render();
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter')       { e.preventDefault(); commit(); }
    else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
  });
  input.addEventListener('blur', commit);
}

// ── Actualizaciones en tiempo real ───────────────────────────────────────────

chrome.storage.onChanged.addListener((changes) => {
  if (changes.config) loadCfg();
  if (changes.timers) {
    timers = changes.timers.newValue || {};
    render();
  }
  if (changes.queuePaused || changes.speechQueue) {
    chrome.runtime.sendMessage({ type: 'get_queue_state' }, renderHold);
  }
  if (changes.speechQueue) voiceQueue  = changes.speechQueue.newValue || [];
  if (changes.nowSpeaking) nowSpeaking = changes.nowSpeaking.newValue || null;
  if (changes.speechQueue || changes.nowSpeaking) render();
});

// ── Cola de voz (lo que suena + pendientes) ───────────────────────────────────
// Se cachea aquí y se pinta dentro de la lista principal en render().

async function loadVoiceState() {
  const { nowSpeaking: ns = null, speechQueue = [] } =
    await chrome.storage.local.get(['nowSpeaking', 'speechQueue']);
  nowSpeaking = ns;
  voiceQueue  = speechQueue;
  render();
}

// ── Pausa de la cola de avisos ────────────────────────────────────────────────

const holdBtn = document.getElementById('btn-hold');

function renderHold(state) {
  if (!state) return;
  holdBtn.classList.toggle('active', state.paused);
  document.body.classList.toggle('paused', state.paused);   // banner + dot naranja
  holdBtn.textContent = state.paused
    ? `▶ Reanudar avisos${state.pending ? ` (${state.pending})` : ''}`
    : '⏸ Pausar avisos';
}

holdBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'toggle_queue' }, renderHold);
});

chrome.runtime.sendMessage({ type: 'get_queue_state' }, renderHold);

// ── Controles del popup ───────────────────────────────────────────────────────

// Borra solo los temporizadores vencidos (no toca los activos).
document.getElementById('btn-clear-expired').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'clear_expired' });
});

// Prueba de voz: pasa por la cola como cualquier aviso (silencia otras pestañas y
// no se corta al cerrar el popup).
document.getElementById('btn-test-voice').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'announce', text: fillMessage(cfg.messages.warn, { nombre: 'familia García', min: cfg.warnBeforeMin }) });
});

// ── Sonidos rápidos (van a la cola de voz con prioridad) ──────────────────────

document.getElementById('btn-snd-cumple').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'play_sound', label: '🎂 Cumpleaños', sound: 'sounds/cumpleanos.mp3' });
});

document.getElementById('btn-snd-beep').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'play_beep', sound: 'sounds/pitido.mp3' });
});

// ── Agregar temporizador manual (un botón por cada duración de producto) ──────

function manualAdd(duration) {
  const family = document.getElementById('man-name').value.trim();
  const time   = document.getElementById('man-time').value;   // "HH:MM" o ""
  chrome.runtime.sendMessage({ type: 'add_manual', family, duration, time });
  document.getElementById('man-name').value = '';
  document.getElementById('man-time').value = '';
}

function renderManualButtons() {
  const mins = [...new Set(cfg.products.map(p => Number(p.minutes)).filter(m => m > 0))].sort((a, b) => a - b);
  const list = mins.length ? mins : [60, 120];
  document.getElementById('man-buttons').innerHTML = list.map(m =>
    `<button class="btn-hold man-add" data-min="${m}" style="padding:6px 12px;">+${fmtMin(m)}</button>`).join('');
}

document.getElementById('man-buttons').addEventListener('click', (e) => {
  const b = e.target.closest('.man-add');
  if (b) manualAdd(Number(b.dataset.min));
});

// ── Configuración ─────────────────────────────────────────────────────────────

async function loadCfg() {
  cfg = await loadConfig();
  document.body.classList.toggle('unconfigured', !cfg.origin || !cfg.salePath || !cfg.products.length);
  renderManualButtons();
  render();
}

const openOptions = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };
document.getElementById('btn-options').addEventListener('click', openOptions);
document.getElementById('setup-link').addEventListener('click', openOptions);

// Sonidos rápidos: los botones aparecen solo si el archivo existe en sounds/.
async function showIfExists(btnId, path) {
  try {
    const r = await fetch(chrome.runtime.getURL(path), { method: 'HEAD' });
    if (!r.ok) return;
    document.getElementById(btnId).hidden = false;
    document.getElementById('sounds').hidden = false;
  } catch (_) { /* no existe */ }
}
showIfExists('btn-snd-cumple', 'sounds/cumpleanos.mp3');
showIfExists('btn-snd-beep',   'sounds/pitido.mp3');

// ── Plantillas de anuncios ────────────────────────────────────────────────────
// Frases reutilizables con un hueco "{}" donde se inserta el nombre del cliente,
// niño o familia. Se reproducen por la misma voz TTS, sin entrar a Translate.

const tplSelect  = document.getElementById('tpl-select');
const tplName    = document.getElementById('tpl-name');
const tplManager = document.getElementById('tpl-manager');
const tplNew     = document.getElementById('tpl-new');
const tplList    = document.getElementById('tpl-list');

let templates = [];

async function loadTemplates() {
  const data = await chrome.storage.local.get('templates');
  templates = data.templates || [];
  renderTemplates();
}

function renderTemplates() {
  tplSelect.innerHTML = templates.length
    ? templates.map((t, i) => `<option value="${i}">${esc(t)}</option>`).join('')
    : '<option value="">— Sin plantillas, crea una —</option>';

  tplList.innerHTML = templates.map((t, i) =>
    `<li><span class="tpl-text" title="${esc(t)}">${esc(t)}</span>` +
    `<button class="tpl-del" data-i="${i}" title="Borrar">✕</button></li>`
  ).join('');

  tplList.querySelectorAll('.tpl-del').forEach(b =>
    b.addEventListener('click', () => deleteTemplate(Number(b.dataset.i)))
  );
}

async function deleteTemplate(i) {
  templates.splice(i, 1);
  await chrome.storage.local.set({ templates });
  renderTemplates();
}

document.getElementById('btn-manage-tpl').addEventListener('click', () => {
  tplManager.style.display = tplManager.style.display === 'none' ? 'block' : 'none';
});

document.getElementById('btn-add-tpl').addEventListener('click', async () => {
  const text = tplNew.value.trim();
  if (!text) return;
  templates.push(text);
  await chrome.storage.local.set({ templates });
  tplNew.value = '';
  renderTemplates();
});

document.getElementById('btn-announce').addEventListener('click', async () => {
  if (tplSelect.value === '') return;
  const tpl = templates[Number(tplSelect.value)];
  if (!tpl) return;
  const name = tplName.value.trim();
  if (tpl.includes('{}') && !name) {          // evita "Feliz cumpleaños , ..."
    tplName.classList.add('inp-error');
    tplName.focus();
    setTimeout(() => tplName.classList.remove('inp-error'), 1500);
    return;
  }
  const text = tpl.includes('{}') ? tpl.replace(/\{\}/g, name) : tpl;
  chrome.runtime.sendMessage({ type: 'announce', text });
  if (name) await chrome.storage.local.set({ lastAnnounceName: name });
});

async function loadLastName() {
  const { lastAnnounceName = '' } = await chrome.storage.local.get('lastAnnounceName');
  if (lastAnnounceName) tplName.value = lastAnnounceName;
}

loadCfg();
load();
loadTemplates();
loadVoiceState();
loadLastName();
setInterval(tick, 1000);
