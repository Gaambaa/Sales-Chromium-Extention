// UUID del producto → duración en minutos.
// Reemplaza estos IDs por los IDs reales de tus productos (ver README).
const PRODUCT_DURATIONS = {
  '00000000-0000-0000-0000-000000000001': 60,
  '00000000-0000-0000-0000-000000000002': 120,
};

const START_OFFSET_MS = 5 * 60 * 1000;   // inicio = venta + 5 min
const WARN_BEFORE_MS  = 10 * 60 * 1000;  // aviso 10 min antes

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

// ── Mensajes entrantes ──────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'new_sale')     handleNewSale(msg.ids || [], msg.sale_note);
  if (msg.type === 'delete_timer') removeTimer(msg.id);
  if (msg.type === 'test_sale')    createTestTimer(msg.duration, msg.family);
  if (msg.type === 'speak_done')   onSpeakDone();
  if (msg.type === 'announce')     enqueueSpeak(msg.text, { priority: true });
  if (msg.type === 'dequeue')      dequeue(msg.id);
  if (msg.type === 'clear_expired') clearExpired();

  // Pausa/reanuda la cola de avisos (botón del popup). Mientras está en pausa,
  // los avisos se acumulan sin sonar; al reanudar se reproducen los pendientes.
  if (msg.type === 'toggle_queue')    { toggleQueue().then(sendResponse); return true; }
  if (msg.type === 'get_queue_state') { queueState().then(sendResponse);  return true; }
});

async function toggleQueue() {
  const { queuePaused = false } = await chrome.storage.local.get('queuePaused');
  const paused = !queuePaused;
  await chrome.storage.local.set({ queuePaused: paused });
  if (!paused) processQueue();                    // reanuda → reproduce pendientes
  await updateBadge();
  return queueState();
}

async function queueState() {
  const { queuePaused = false, speechQueue = [] } =
    await chrome.storage.local.get(['queuePaused', 'speechQueue']);
  return { paused: queuePaused, pending: speechQueue.length };
}

// Borra solo los temporizadores vencidos (y limpia sus alarmas por si quedaran).
async function clearExpired() {
  const { timers = {} } = await chrome.storage.local.get('timers');
  for (const id of Object.keys(timers)) {
    if (timers[id].expired) {
      await chrome.alarms.clear(`warn_${id}`);
      await chrome.alarms.clear(`expire_${id}`);
      delete timers[id];
    }
  }
  await chrome.storage.local.set({ timers });
}

// Badge del ícono: avisa que la cola está EN PAUSA aunque el popup esté cerrado.
// En pausa, parpadea (aparece/desaparece) sobre fondo naranja mostrando el nº de
// pendientes (o "II" si no hay). Nota MV3: si el service worker se suspende, el badge
// queda fijo naranja y el parpadeo se reanuda cuando el worker despierta.
let blinkTimer = null;
let blinkOn = true;
let pausedBadgeText = 'II';

function startBlink() {
  if (blinkTimer !== null) return;
  blinkOn = true;
  chrome.action.setBadgeText({ text: pausedBadgeText });
  blinkTimer = setInterval(() => {
    blinkOn = !blinkOn;
    chrome.action.setBadgeText({ text: blinkOn ? pausedBadgeText : '' });
  }, 600);
}

function stopBlink() {
  if (blinkTimer !== null) {
    clearInterval(blinkTimer);
    blinkTimer = null;
  }
}

async function updateBadge() {
  const { queuePaused = false, speechQueue = [] } =
    await chrome.storage.local.get(['queuePaused', 'speechQueue']);
  if (queuePaused) {
    pausedBadgeText = speechQueue.length ? String(speechQueue.length) : 'II';
    await chrome.action.setBadgeBackgroundColor({ color: '#f59e0b' });
    startBlink();
  } else {
    stopBlink();
    await chrome.action.setBadgeText({ text: '' });
  }
}

updateBadge();   // refleja el estado al (re)iniciar el service worker

let duckedTabIds = [];
let restoreTimer = null;

// Cola de anuncios: se reproduce uno a la vez. La música se restaura solo
// cuando la cola queda vacía, para que dos ventas seguidas no se pisen ni
// dejen la música muteada. La cola y el estado de pausa viven en storage para
// sobrevivir a que el service worker se duerma (MV3); 'speaking' es solo un
// guard de reentrada de la instancia viva.
let speaking = false;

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
    const dur = PRODUCT_DURATIONS[id];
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
  enqueueSpeak(`Atención ${t.family}, les queda 10 minutos de tiempo`);
}

async function handleExpire(timerId) {
  const { timers = {} } = await chrome.storage.local.get('timers');
  const t = timers[timerId];
  if (!t) return;

  t.expired = true;
  await chrome.storage.local.set({ timers });
  enqueueSpeak(`Atención ${t.family}, su tiempo ha terminado. Si desean aumentar su tiempo, por favor acérquense a caja`);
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

// priority=true encola al frente: el anuncio será el siguiente en sonar, pero
// sin cortar el que ya esté reproduciéndose.
// Cada ítem es { id, text } para poder mostrarlo y eliminarlo desde el popup.
async function enqueueSpeak(text, { priority = false } = {}) {
  const item = { id: uid(), text };
  const { speechQueue = [] } = await chrome.storage.local.get('speechQueue');
  if (priority) speechQueue.unshift(item);
  else          speechQueue.push(item);
  await chrome.storage.local.set({ speechQueue });
  await updateBadge();
  if (!speaking) processQueue();
}

// Quita un ítem pendiente de la cola (botón ✕ del popup).
async function dequeue(id) {
  const { speechQueue = [] } = await chrome.storage.local.get('speechQueue');
  await chrome.storage.local.set({ speechQueue: speechQueue.filter(it => it.id !== id) });
  await updateBadge();
}

async function processQueue() {
  if (speaking) return;                           // ya hay un anuncio en curso
  const { queuePaused = false, speechQueue = [] } =
    await chrome.storage.local.get(['queuePaused', 'speechQueue']);
  if (queuePaused) return;                         // en pausa: los avisos esperan
  if (speechQueue.length === 0) {
    await chrome.storage.local.set({ nowSpeaking: null });
    await restoreVolume();                        // todo dicho → recuperar música
    return;
  }
  speaking = true;
  const item = speechQueue.shift();
  await chrome.storage.local.set({ speechQueue, nowSpeaking: item });
  await updateBadge();
  try {
    await ensureOffscreen();
    await duckVolume();                           // baja música otras pestañas
    await new Promise(r => setTimeout(r, 200));   // margen si recién se creó

    // Seguro: si el anuncio no avisa fin (error), pasa al siguiente tras 30s
    clearTimeout(restoreTimer);
    restoreTimer = setTimeout(onSpeakDone, 30000);
    chrome.runtime.sendMessage({ type: 'speak', target: 'offscreen', text: item.text });
  } catch (e) {
    console.error('[ManillasTimer] speak error:', e);
    onSpeakDone();
  }
}

// Anuncio actual terminó (o falló): reproduce el siguiente, o restaura la música.
async function onSpeakDone() {
  clearTimeout(restoreTimer);
  speaking = false;
  await chrome.storage.local.set({ nowSpeaking: null });
  processQueue();
}

// ── Silenciar audio de otras pestañas durante el anuncio ──────────────────────
// Mute a nivel de pestaña: funciona con cualquier reproductor (YouTube, Spotify,
// Web Audio API, etc.). Solo silencia pestañas que sonaban y no estaban ya muteadas.

async function duckVolume() {
  try {
    const tabs = await chrome.tabs.query({ audible: true });
    for (const tab of tabs) {
      if (tab.mutedInfo && tab.mutedInfo.muted) continue; // ya estaba muteada
      try {
        await chrome.tabs.update(tab.id, { muted: true });
        if (!duckedTabIds.includes(tab.id)) duckedTabIds.push(tab.id);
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
