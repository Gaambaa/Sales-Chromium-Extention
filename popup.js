const listEl  = document.getElementById('list');
const countEl = document.getElementById('count');

let timers = {};
let voiceQueue = [];   // anuncios/avisos pendientes (storage 'speechQueue')
let nowSpeaking = null; // ítem que suena ahora (storage 'nowSpeaking')

// ── Carga inicial ────────────────────────────────────────────────────────────

async function load() {
  const data = await chrome.storage.local.get('timers');
  timers = data.timers || {};
  render();
}

// ── Render ───────────────────────────────────────────────────────────────────

function render() {
  const now     = Date.now();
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
    const remaining = t.endTime - now;
    const state     = t.expired || remaining <= 0 ? 'expired'
                    : remaining <= 10 * 60 * 1000   ? 'warning'
                    : 'ok';
    const display   = state === 'expired' ? 'VENCIDO' : fmtMs(remaining);
    const endStr    = new Date(t.endTime).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
    const startStr  = new Date(t.startTime).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
    const durLabel  = t.duration % 60 === 0 ? `${t.duration / 60}h` : `${t.duration}min`;

    return `
      <div class="timer ${state}">
        <div class="timer-info">
          <div class="timer-top">
            <span class="timer-family">${esc(t.family)}</span>
            <span class="badge">${durLabel}</span>
          </div>
          <div class="timer-countdown">${display}</div>
          <div class="timer-detail">${startStr} → ${endStr}</div>
        </div>
        <button class="btn-del" data-id="${t.id}" title="Eliminar">✕</button>
      </div>`;
  });

  if (voiceRows.length === 0 && timerRows.length === 0) {
    listEl.innerHTML = '<p class="empty">Sin temporizadores activos</p>';
    return;
  }

  listEl.innerHTML = voiceRows.join('') + timerRows.join('');

  listEl.querySelectorAll('.btn-del').forEach(btn => {
    btn.addEventListener('click', () => deleteTimer(btn.dataset.id));
  });
  listEl.querySelectorAll('.vq-del').forEach(b => {
    b.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'dequeue', id: b.dataset.id }));
  });
}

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
      ${isNow ? '' : `<button class="vq-del" data-id="${item.id}" title="Quitar de la cola">✕</button>`}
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
    .replace(/>/g, '&gt;');
}

// ── Acciones ─────────────────────────────────────────────────────────────────

async function deleteTimer(id) {
  await chrome.runtime.sendMessage({ type: 'delete_timer', id });
  delete timers[id];
  render();
}

// ── Actualizaciones en tiempo real ───────────────────────────────────────────

chrome.storage.onChanged.addListener((changes) => {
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
  holdBtn.textContent = state.paused
    ? `▶ Reanudar avisos${state.pending ? ` (${state.pending})` : ''}`
    : '⏸ Pausar avisos';
}

holdBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'toggle_queue' }, renderHold);
});

chrome.runtime.sendMessage({ type: 'get_queue_state' }, renderHold);

// ── Botones de prueba ────────────────────────────────────────────────────────

document.getElementById('btn-test-1h').addEventListener('click', () => {
  // Simula 1 manilla de 1h con timer de 2 min reales (ignora offset de 5 min)
  chrome.runtime.sendMessage({ type: 'test_sale', duration: 60, family: 'Familia Prueba Uno' });
});

document.getElementById('btn-test-2h').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'test_sale', duration: 120, family: 'Familia Prueba Dos' });
});

document.getElementById('btn-test-combo').addEventListener('click', () => {
  // Simula una venta combo real: 1 manilla 1h + 1 manilla 2h.
  // Pasa por la MISMA lógica que una venta real (new_sale) → debe crear 2 timers.
  // Usa los mismos IDs que PRODUCT_DURATIONS en background.js.
  chrome.runtime.sendMessage({
    type: 'new_sale',
    ids: [
      '00000000-0000-0000-0000-000000000002',  // 2h
      '00000000-0000-0000-0000-000000000001',  // 1h
    ],
    sale_note: 'Familia Combo Prueba',
  });
});

document.getElementById('btn-clear').addEventListener('click', async () => {
  await chrome.storage.local.set({ timers: {} });
  timers = {};
  render();
});

// Prueba de voz directa con Google TTS — funciona en Linux también (audio MP3)
document.getElementById('btn-test-voice').addEventListener('click', () => {
  const text = 'Atención García, les queda 10 minutos de tiempo';
  const url  = 'https://translate.google.com/translate_tts'
             + '?ie=UTF-8&client=tw-ob&tl=es&q=' + encodeURIComponent(text);
  const audio = new Audio(url);
  audio.onerror = () => console.error('[ManillasTimer] Google TTS falló (¿internet?)');
  audio.play().catch(e => console.error('[ManillasTimer] play falló:', e));
});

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

document.getElementById('btn-announce').addEventListener('click', () => {
  if (tplSelect.value === '') return;
  const tpl = templates[Number(tplSelect.value)];
  if (!tpl) return;
  const name = tplName.value.trim();
  const text = tpl.includes('{}') ? tpl.replace(/\{\}/g, name) : tpl;
  chrome.runtime.sendMessage({ type: 'announce', text });
  tplName.value = '';
});

load();
loadTemplates();
loadVoiceState();
setInterval(render, 1000);
