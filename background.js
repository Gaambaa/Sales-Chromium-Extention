// UUID del producto → duración en minutos.
// Reemplaza estos IDs por los IDs reales de tus productos (ver README).
const MANILLA_DURATIONS = {
  '00000000-0000-0000-0000-000000000001': 60,
  '00000000-0000-0000-0000-000000000002': 120,
};

const START_OFFSET_MS = 5 * 60 * 1000;   // inicio = venta + 5 min
const WARN_BEFORE_MS  = 10 * 60 * 1000;  // aviso 10 min antes

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

// ── Mensajes entrantes ──────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'new_sale')     handleNewSale(msg.ids || [], msg.sale_note);
  if (msg.type === 'delete_timer') removeTimer(msg.id);
  if (msg.type === 'test_sale')    createTestTimer(msg.duration, msg.family);
  if (msg.type === 'speak_done')   restoreVolume();
});

let duckedTabIds = [];
let restoreTimer = null;

// ── Alarmas ─────────────────────────────────────────────────────────────────

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name.startsWith('warn_'))   handleWarn(alarm.name.slice(5));
  if (alarm.name.startsWith('expire_')) handleExpire(alarm.name.slice(7));
});

// ── Lógica de ventas ─────────────────────────────────────────────────────────

async function handleNewSale(ids, saleNote) {
  const family = (saleNote || '').trim() || 'familia';
  const now = Date.now();
  const startTime = now + START_OFFSET_MS;

  // Agrupar por duración — múltiples IDs del mismo tipo = 1 solo timer
  const durationsFound = new Set();
  for (const id of ids) {
    const dur = MANILLA_DURATIONS[id];
    if (dur !== undefined) durationsFound.add(dur);
  }
  if (durationsFound.size === 0) return;

  const { timers = {} } = await chrome.storage.local.get('timers');

  for (const duration of durationsFound) {
    const id = uid();
    const endTime  = startTime + duration * 60 * 1000;
    const warnTime = endTime - WARN_BEFORE_MS;

    timers[id] = { id, family, duration, startTime, endTime, expired: false };

    if (warnTime > now) {
      chrome.alarms.create(`warn_${id}`, { when: warnTime });
    }
    chrome.alarms.create(`expire_${id}`, { when: endTime });
  }

  await chrome.storage.local.set({ timers });
}

async function handleWarn(timerId) {
  const { timers = {} } = await chrome.storage.local.get('timers');
  const t = timers[timerId];
  if (!t) return;
  await speak(`Atención ${t.family}, les queda 10 minutos de tiempo`);
}

async function handleExpire(timerId) {
  const { timers = {} } = await chrome.storage.local.get('timers');
  const t = timers[timerId];
  if (!t) return;

  t.expired = true;
  await chrome.storage.local.set({ timers });
  await speak(`Atención ${t.family}, su tiempo ha terminado. Si desean aumentar su tiempo, por favor acérquense a caja`);
}

// Timer de prueba: dura 2 min reales, aviso a 1 min — sin offset de 5 min
async function createTestTimer(duration, family) {
  const id  = uid();
  const now = Date.now();
  const endTime  = now + 2 * 60 * 1000;
  const warnTime = now + 1 * 60 * 1000;

  const { timers = {} } = await chrome.storage.local.get('timers');
  timers[id] = { id, family, duration, startTime: now, endTime, expired: false };
  await chrome.storage.local.set({ timers });

  chrome.alarms.create(`warn_${id}`,   { when: warnTime });
  chrome.alarms.create(`expire_${id}`, { when: endTime });
}

async function removeTimer(id) {
  await chrome.alarms.clear(`warn_${id}`);
  await chrome.alarms.clear(`expire_${id}`);
  const { timers = {} } = await chrome.storage.local.get('timers');
  delete timers[id];
  await chrome.storage.local.set({ timers });
}

// ── Síntesis de voz vía documento offscreen ─────────────────────────────────
// Offscreen reproduce un MP3 de Google Translate TTS (voz natural). Si falla,
// cae a la voz del sistema (Web Speech). No depende de pestaña abierta.

async function speak(text) {
  try {
    await ensureOffscreen();
    await duckVolume();                           // baja música otras pestañas
    await new Promise(r => setTimeout(r, 200));   // margen si recién se creó
    chrome.runtime.sendMessage({ type: 'speak', target: 'offscreen', text });

    // Seguro: si el anuncio no avisa fin (error), restaura tras 30s
    clearTimeout(restoreTimer);
    restoreTimer = setTimeout(restoreVolume, 30000);
  } catch (e) {
    console.error('[ManillasTimer] speak error:', e);
    restoreVolume();
  }
}

// ── Silenciar audio de otras pestañas durante el anuncio ──────────────────────
// Mute a nivel de pestaña: funciona con cualquier reproductor (YouTube, Spotify,
// Web Audio API, etc.). Solo silencia pestañas que sonaban y no estaban ya muteadas.

async function duckVolume() {
  try {
    const tabs = await chrome.tabs.query({ audible: true });
    duckedTabIds = [];
    for (const tab of tabs) {
      if (tab.mutedInfo && tab.mutedInfo.muted) continue; // ya estaba muteada
      try {
        await chrome.tabs.update(tab.id, { muted: true });
        duckedTabIds.push(tab.id);
      } catch (_) { /* pestaña inaccesible, ignorar */ }
    }
  } catch (e) {
    console.error('[ManillasTimer] mute error:', e);
  }
}

async function restoreVolume() {
  clearTimeout(restoreTimer);
  restoreTimer = null;
  const ids = duckedTabIds;
  duckedTabIds = [];
  for (const tabId of ids) {
    try {
      await chrome.tabs.update(tabId, { muted: false });
    } catch (_) { /* pestaña cerrada, ignorar */ }
  }
}

async function ensureOffscreen() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
  });
  if (contexts.length > 0) return;

  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['AUDIO_PLAYBACK'],
    justification: 'Anuncios de voz para temporizadores de manillas',
  });
}
