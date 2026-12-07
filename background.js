importScripts('config.js');   // DEFAULT_CONFIG, loadConfig, todayAtStr, fillMessage

const MIN = 60 * 1000;

// Tiempo máximo que puede durar un ítem de la cola. Si el audio no avisa fin
// (se colgó, se cerró el documento de audio), se corta y pasa al siguiente.
const SOUND_MAX_MS = 120 * 1000;   // canciones (cumpleaños dura ~58 s)
const speakMaxMs = (text) => 20000 + String(text).length * 150;   // voz: según largo

// Canción y sonido de "Llamar": el propio (subido en Ajustes) si hay; si no, el de
// la carpeta sounds/.
const SOUND_KEYS = { 'sounds/cumpleanos.mp3': 'cumple', 'sounds/pitido.mp3': 'beep' };

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

// Todas las lecturas-modificaciones-escrituras de storage pasan por aquí, una
// detrás de otra. Sin esto, dos eventos casi simultáneos (un aviso y una venta,
// dos alarmas) leían el mismo estado y uno pisaba al otro: avisos que no sonaban
// o sonaban dos veces. Una función serializada NO debe esperar (await) a otra
// serializada: se trabaría. Puede lanzarla sin await.
let lock = Promise.resolve();
function serial(fn) {
  const run = lock.then(() => fn());
  lock = run.catch(e => console.error('[SalesTimer]', e));
  return run;
}

// ── Mensajes entrantes ──────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.target === 'offscreen') return;   // mensajes para el reproductor
  if (msg.type === 'new_sale')     handleNewSale(msg.ids || [], msg.sale_note, msg.saleId);
  if (msg.type === 'request_rejected') rejectRequest(msg.reqId);
  if (msg.type === 'delete_timer') removeTimer(msg.id);
  if (msg.type === 'rename_timer') renameTimer(msg.id, msg.family);
  if (msg.type === 'add_manual')   addManualTimer(msg.family, msg.duration, msg.time);
  if (msg.type === 'add_hour')     handleAddHour(msg.id);
  if (msg.type === 'clear_expired') clearExpired();
  if (msg.type === 'speak_done')   onSpeakDone(msg.id);
  if (msg.type === 'stop_current') stopCurrent();
  if (msg.type === 'dequeue')      dequeue(msg.id);
  if (msg.type === 'reannounce')   reannounce(msg.id);
  if (msg.type === 'restore_timer') restoreTimer(msg.timer);
  // Anunciar: cada clic entra a la cola (se puede repetir un llamado sin esperar).
  // Canción: si ya suena o está en cola, no se repite. Responden { added, position }.
  if (msg.type === 'announce')   { enqueueSpeak(msg.text,  { priority: true }).then(r => sendResponse?.(r)); return true; }
  if (msg.type === 'play_sound') { enqueueSpeak(msg.label, { priority: true, dedupe: true, sound: msg.sound }).then(r => sendResponse?.(r)); return true; }
  if (msg.type === 'play_beep')  { const r = beepNow(msg.sound); sendResponse?.(r); return; }
  if (msg.type === 'capture')      saveCapture(msg.req);

  // Pausa/reanuda la cola de avisos (botón del panel). Mientras está en pausa,
  // los avisos se acumulan sin sonar; al reanudar se reproducen los pendientes.
  if (msg.type === 'toggle_queue')    { toggleQueue().then(sendResponse); return true; }
  if (msg.type === 'get_queue_state') { queueState().then(sendResponse);  return true; }
});

async function toggleQueue() {
  const paused = await serial(async () => {
    const { queuePaused = false } = await chrome.storage.local.get('queuePaused');
    await chrome.storage.local.set({ queuePaused: !queuePaused });
    await updateBadge();
    return !queuePaused;
  });
  if (!paused) processQueue();                    // reanuda → reproduce pendientes
  return queueState();
}

async function queueState() {
  const { queuePaused = false, speechQueue = [] } =
    await chrome.storage.local.get(['queuePaused', 'speechQueue']);
  return { paused: queuePaused, pending: speechQueue.length };
}

// Borra solo los temporizadores vencidos (y limpia sus alarmas por si quedaran).
function clearExpired() {
  return serial(async () => {
    const { timers = {} } = await chrome.storage.local.get('timers');
    for (const id of Object.keys(timers)) {
      if (timers[id].expired) {
        await chrome.alarms.clear(`warn_${id}`);
        await chrome.alarms.clear(`expire_${id}`);
        delete timers[id];
      }
    }
    await chrome.storage.local.set({ timers });
  });
}

// Badge del ícono: avisa que la cola está EN PAUSA aunque el panel esté cerrado.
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

// ── Arranque ─────────────────────────────────────────────────────────────────

// El ícono abre el panel lateral (queda abierto al lado del sistema de ventas).
chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true })?.catch(() => {});

updateBadge();     // refleja el estado al (re)iniciar el service worker
processQueue();    // retoma la cola si quedó algo pendiente o colgado

// Chrome se cerró con algo sonando: ese audio ya no existe. Se suelta y se
// des-silencian las pestañas.
chrome.runtime.onStartup.addListener(() => {
  serial(async () => {
    await chrome.storage.local.set({ nowSpeaking: null });
    await chrome.alarms.clear('speak_timeout');
  });
  processQueue();
});

// ── Alarmas ─────────────────────────────────────────────────────────────────

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name.startsWith('warn_'))   handleWarn(alarm.name.slice(5));
  if (alarm.name.startsWith('expire_')) handleExpire(alarm.name.slice(7));
  if (alarm.name === 'speak_timeout')   onSpeakTimeout();
});

// ── Lógica de ventas ─────────────────────────────────────────────────────────

// Horario de cierre (si está activado en opciones).
//  lateStart: desde esa hora, toda venta/extensión vence a la hora de cierre.
//  lastSale:  desde esa hora no se extiende y el mensaje final cambia.
function lateWindow(cfg, now)  { return cfg.closing.enabled && now >= todayAtStr(cfg.closing.lateStart); }
function afterLastSale(cfg, now) { return cfg.closing.enabled && now >= todayAtStr(cfg.closing.lastSale); }
function closeTime(cfg)        { return todayAtStr(cfg.closing.close); }

function scheduleAlarms(cfg, id, endTime, now) {
  const warnTime = endTime - cfg.warnBeforeMin * MIN;
  if (warnTime > now) chrome.alarms.create(`warn_${id}`,   { when: warnTime });
  if (endTime  > now) chrome.alarms.create(`expire_${id}`, { when: endTime });
}

// La venta llega apenas el sistema la ENVÍA. Si el servidor la rechaza después,
// rejectRequest() borra los temporizadores creados con ese saleId.
function handleNewSale(ids, saleNote, saleId) {
  return serial(async () => {
    const cfg = await loadConfig();
    const family = (saleNote || '').trim() || 'familia';
    const now = Date.now();
    const startTime = now + cfg.startOffsetMin * MIN;

    // Agrupar por duración — varios productos del mismo tiempo = 1 solo temporizador
    const minutesById = Object.fromEntries(cfg.products.map(p => [String(p.id), Number(p.minutes)]));
    const durationsFound = new Set();
    for (const id of ids) {
      const dur = minutesById[String(id)];
      if (dur > 0) durationsFound.add(dur);
    }
    if (durationsFound.size === 0) return;

    const { timers = {} } = await chrome.storage.local.get('timers');
    for (const duration of durationsFound) {
      const id = uid();
      const endTime = lateWindow(cfg, now) ? closeTime(cfg) : startTime + duration * MIN;
      timers[id] = { id, family, duration, startTime, endTime, expired: endTime <= now };
      if (saleId) timers[id].saleId = saleId;
      scheduleAlarms(cfg, id, endTime, now);
    }
    await chrome.storage.local.set({ timers });
  });
}

async function handleWarn(timerId) {
  const cfg = await loadConfig();
  const { timers = {} } = await chrome.storage.local.get('timers');
  const t = timers[timerId];
  if (!t || t.expired) return;
  enqueueSpeak(fillMessage(cfg.messages.warn, { nombre: t.family, min: cfg.warnBeforeMin }));
}

async function handleExpire(timerId) {
  const t = await serial(async () => {
    const { timers = {} } = await chrome.storage.local.get('timers');
    const t = timers[timerId];
    if (!t || t.expired) return null;
    t.expired = true;
    await chrome.storage.local.set({ timers });
    return t;
  });
  if (!t) return;

  const cfg = await loadConfig();
  const tpl = afterLastSale(cfg, Date.now()) ? cfg.messages.expireClosing : cfg.messages.expire;
  enqueueSpeak(fillMessage(tpl, { nombre: t.family, min: cfg.warnBeforeMin }));
}

// El servidor rechazó un envío (error 400 o más): se quitan los temporizadores de
// esa venta y, si estaba aprendiendo, la captura (no era una venta válida).
function rejectRequest(reqId) {
  if (!reqId) return;
  return serial(async () => {
    const { timers = {}, captures = [] } = await chrome.storage.local.get(['timers', 'captures']);
    let changed = false;
    for (const id of Object.keys(timers)) {
      if (timers[id].saleId !== reqId) continue;
      await chrome.alarms.clear(`warn_${id}`);
      await chrome.alarms.clear(`expire_${id}`);
      delete timers[id];
      changed = true;
    }
    const kept = captures.filter(c => c.reqId !== reqId);
    if (changed) await chrome.storage.local.set({ timers });
    if (kept.length !== captures.length) await chrome.storage.local.set({ captures: kept });
  });
}

// Alta MANUAL de un temporizador (venta fuera del sistema, o uno borrado por
// error). Hora de inicio "HH:MM" opcional: sin hora arranca ahora. Si ya venció,
// queda marcado como vencido.
function addManualTimer(family, duration, time) {
  return serial(async () => {
    const cfg = await loadConfig();
    family = (family || '').trim() || 'familia';
    const now = Date.now();
    const startTime = time && /^\d{1,2}:\d{2}$/.test(time) ? todayAtStr(time) : now;
    const endTime   = startTime + duration * MIN;
    const id = uid();

    const { timers = {} } = await chrome.storage.local.get('timers');
    timers[id] = { id, family, duration, startTime, endTime, expired: endTime <= now };
    await chrome.storage.local.set({ timers });
    scheduleAlarms(cfg, id, endTime, now);
  });
}

// Extender: suma extendMin desde el vencimiento anterior, NO desde ahora. Si el
// cliente venció y se quedó jugando, ese rato cuenta como parte del tiempo nuevo.
function handleAddHour(timerId) {
  return serial(async () => {
    const cfg = await loadConfig();
    const now = Date.now();
    if (afterLastSale(cfg, now)) return;     // pasada la última venta no se extiende

    const { timers = {} } = await chrome.storage.local.get('timers');
    const t = timers[timerId];
    if (!t) return;

    const newEndTime = lateWindow(cfg, now) ? closeTime(cfg) : t.endTime + cfg.extendMin * MIN;

    await chrome.alarms.clear(`warn_${timerId}`);
    await chrome.alarms.clear(`expire_${timerId}`);
    t.endTime  = newEndTime;
    t.duration += cfg.extendMin;
    t.expired  = newEndTime <= now;
    scheduleAlarms(cfg, timerId, newEndTime, now);
    await chrome.storage.local.set({ timers });
  });
}

// "Deshacer" del panel: vuelve a poner un temporizador borrado, con sus alarmas.
function restoreTimer(t) {
  if (!t || !t.id || !t.endTime) return;
  return serial(async () => {
    const cfg = await loadConfig();
    const now = Date.now();
    const { timers = {} } = await chrome.storage.local.get('timers');
    t.expired = t.endTime <= now;
    timers[t.id] = t;
    await chrome.storage.local.set({ timers });
    scheduleAlarms(cfg, t.id, t.endTime, now);
  });
}

// "Volver a avisar": repite el aviso que corresponde según el estado.
async function reannounce(id) {
  const { timers = {} } = await chrome.storage.local.get('timers');
  const t = timers[id];
  if (!t) return;
  const cfg = await loadConfig();
  const now = Date.now();
  if (t.expired || t.endTime <= now) {
    const tpl = afterLastSale(cfg, now) ? cfg.messages.expireClosing : cfg.messages.expire;
    enqueueSpeak(fillMessage(tpl, { nombre: t.family, min: cfg.warnBeforeMin }), { priority: true });
  } else {
    const min = Math.max(1, Math.round((t.endTime - now) / MIN));
    const text = fillMessage(cfg.messages.warn, { nombre: t.family, min }).replace(/quedan 1 minutos/g, 'queda 1 minuto');
    enqueueSpeak(text, { priority: true });
  }
}

function removeTimer(id) {
  return serial(async () => {
    await chrome.alarms.clear(`warn_${id}`);
    await chrome.alarms.clear(`expire_${id}`);
    const { timers = {} } = await chrome.storage.local.get('timers');
    delete timers[id];
    await chrome.storage.local.set({ timers });
  });
}

// Cambia el nombre (familia) de un temporizador ya guardado. Los avisos leen
// family desde storage al dispararse, así que usan el nombre corregido.
function renameTimer(id, family) {
  return serial(async () => {
    const { timers = {} } = await chrome.storage.local.get('timers');
    if (!timers[id]) return;
    timers[id].family = (family || '').trim() || 'familia';
    await chrome.storage.local.set({ timers });
  });
}

// ── Cola de voz ──────────────────────────────────────────────────────────────
// Un solo ítem suena a la vez. Todo el estado vive en storage, porque Chrome
// duerme el service worker a los ~30 s sin eventos (la canción de cumpleaños
// dura más): 'nowSpeaking' = lo que suena, con hora de inicio y tiempo máximo;
// 'speechQueue' = pendientes. El reproductor avisa fin con el id del ítem, y un
// aviso de fin que no es del ítem actual se ignora.

// priority=true (anuncios, canción): pasa delante de los avisos automáticos, en el
// orden en que se pidieron, sin cortar lo que ya esté sonando.
// dedupe=true: si lo mismo ya suena o está en cola, no se agrega otra vez.
async function enqueueSpeak(text, { priority = false, sound = null, dedupe = false } = {}) {
  const result = await serial(async () => {
    const item = { id: uid(), text };
    if (sound) item.sound = sound;
    const { speechQueue = [], nowSpeaking = null } = await chrome.storage.local.get(['speechQueue', 'nowSpeaking']);
    if (dedupe) {
      const same = (it) => it && (sound ? it.sound === sound : !it.sound && it.text === text);
      if (same(nowSpeaking)) return { added: false, position: 0 };
      const at = speechQueue.findIndex(same);
      if (at !== -1) return { added: false, position: at + 1 };
    }
    if (priority) {
      // Delante de los avisos, pero detrás de otros anuncios ya pedidos (en orden).
      item.priority = true;
      const at = speechQueue.findIndex(it => !it.priority);
      speechQueue.splice(at === -1 ? speechQueue.length : at, 0, item);
    } else {
      speechQueue.push(item);
    }
    await chrome.storage.local.set({ speechQueue });
    await updateBadge();
    return { added: true, position: speechQueue.indexOf(item) + 1 };
  });
  if (result.added) processQueue();
  return result;
}

// Quita un ítem pendiente de la cola (botón ✕ del panel).
function dequeue(id) {
  return serial(async () => {
    const { speechQueue = [] } = await chrome.storage.local.get('speechQueue');
    await chrome.storage.local.set({ speechQueue: speechQueue.filter(it => it.id !== id) });
    await updateBadge();
  });
}

function processQueue() {
  return serial(async () => {
    const { queuePaused = false, speechQueue = [], nowSpeaking = null } =
      await chrome.storage.local.get(['queuePaused', 'speechQueue', 'nowSpeaking']);

    if (nowSpeaking) {
      if (Date.now() - nowSpeaking.startedAt < nowSpeaking.maxMs) return;  // sigue sonando
      await sendToPlayer({ type: 'stop' });                                 // colgado → cortar
    }
    if (queuePaused || speechQueue.length === 0) {
      if (nowSpeaking) await chrome.storage.local.set({ nowSpeaking: null });
      await chrome.alarms.clear('speak_timeout');
      await restoreVolume();          // nada sonando (vacía o en pausa) → recuperar música
      return;
    }

    const item = speechQueue.shift();
    item.startedAt = Date.now();
    // Canción propia más larga: el corte de seguridad se alarga.
    const { customSounds = {} } = await chrome.storage.local.get('customSounds');
    const own = item.sound && customSounds[SOUND_KEYS[item.sound]];
    item.maxMs = item.sound ? Math.max(SOUND_MAX_MS, own ? own.duration * 1000 + 10000 : 0) : speakMaxMs(item.text);
    await chrome.storage.local.set({ speechQueue, nowSpeaking: item });
    await chrome.alarms.create('speak_timeout', { when: item.startedAt + item.maxMs + 1000 });
    await updateBadge();

    try {
      await ensureOffscreen();
      await duckVolume();                           // silencia música de otras pestañas
      const { voice = null } = item.sound ? {} : await chrome.storage.local.get('voice');
      await sendToPlayer(item.sound
        ? { type: 'play', id: item.id, url: chrome.runtime.getURL(item.sound), custom: SOUND_KEYS[item.sound] }
        : { type: 'play', id: item.id, text: item.text, voice });
    } catch (e) {
      console.error('[SalesTimer] speak error:', e);
      await chrome.storage.local.set({ nowSpeaking: null });
      processQueue();                               // sin await: siguiente ítem
    }
  });
}

// El reproductor terminó un ítem. Solo cuenta si es el que está sonando.
async function onSpeakDone(id) {
  const advanced = await serial(async () => {
    const { nowSpeaking = null } = await chrome.storage.local.get('nowSpeaking');
    if (!nowSpeaking || nowSpeaking.id !== id) return false;
    await chrome.storage.local.set({ nowSpeaking: null });
    return true;
  });
  if (advanced) processQueue();
}

// Botón ⏹: corta lo que suena y pasa al siguiente.
async function stopCurrent() {
  await serial(async () => {
    await sendToPlayer({ type: 'stop' });
    await chrome.storage.local.set({ nowSpeaking: null });
  });
  processQueue();
}

// El ítem actual pasó su tiempo máximo sin avisar fin: processQueue lo corta.
function onSpeakTimeout() {
  processQueue();
}

// Envía al documento offscreen. Si no existe (Chrome lo cerró), no falla.
async function sendToPlayer(msg) {
  try {
    await chrome.runtime.sendMessage({ ...msg, target: 'offscreen' });
  } catch (_) { /* sin reproductor abierto */ }
}

// ── Silenciar audio de otras pestañas durante el anuncio ──────────────────────
// Mute a nivel de pestaña: funciona con cualquier reproductor (YouTube, Spotify,
// Web Audio API, etc.). Solo silencia pestañas que sonaban y no estaban ya muteadas.
// La lista vive en storage: si el worker se duerme durante la canción, al
// despertar sabe qué des-silenciar.

async function duckVolume() {
  try {
    const { duckedTabs = [] } = await chrome.storage.local.get('duckedTabs');
    const ids = new Set(duckedTabs);
    const tabs = await chrome.tabs.query({ audible: true });
    for (const tab of tabs) {
      if (tab.mutedInfo && tab.mutedInfo.muted) continue; // ya estaba muteada
      try {
        await chrome.tabs.update(tab.id, { muted: true });
        ids.add(tab.id);
      } catch (_) { /* pestaña inaccesible, ignorar */ }
    }
    await chrome.storage.local.set({ duckedTabs: [...ids] });
  } catch (e) {
    console.error('[SalesTimer] mute error:', e);
  }
}

async function restoreVolume() {
  const { duckedTabs = [] } = await chrome.storage.local.get('duckedTabs');
  if (!duckedTabs.length) return;
  await chrome.storage.local.set({ duckedTabs: [] });
  for (const tabId of duckedTabs) {
    try {
      await chrome.tabs.update(tabId, { muted: false });
    } catch (_) { /* pestaña cerrada, ignorar */ }
  }
}

// Botón "Llamar": suena YA, por fuera de la cola, encima de lo que esté sonando.
// Ignora pulsaciones repetidas mientras el sonido todavía suena (~4 s).
let lastBeepAt = 0;
function beepNow(sound) {
  if (Date.now() - lastBeepAt < 4000) return { added: false };
  lastBeepAt = Date.now();
  playBeep(sound);
  return { added: true };
}

async function playBeep(sound) {
  try {
    await ensureOffscreen();
    await sendToPlayer({ type: 'beep_now', url: chrome.runtime.getURL(sound), custom: SOUND_KEYS[sound] });
  } catch (e) {
    console.error('[SalesTimer] beep error:', e);
  }
}

// Crea el documento de audio una sola vez aunque lo pidan dos cosas a la vez
// (antes, "Llamar" + un aviso al mismo tiempo hacía fallar al aviso).
let creatingOffscreen = null;
async function ensureOffscreen() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (contexts.length > 0) return;
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['AUDIO_PLAYBACK'],
      justification: 'Anuncios de voz de los temporizadores',
    }).finally(() => { creatingOffscreen = null; });
  }
  await creatingOffscreen;
}

// ── Captura de la venta en el sistema del negocio ────────────────────────────
// injected.js (mundo de la página) engancha fetch/XHR; bridge.js (mundo aislado)
// decide si es la venta configurada o, en modo aprender, la guarda aquí para que
// la página de opciones la muestre. Los scripts se registran solo para el origen
// que el usuario configuró y autorizó.

const MAX_CAPTURES = 15;

function saveCapture(req) {
  return serial(async () => {
    const { captures = [] } = await chrome.storage.local.get('captures');
    captures.unshift({ ...req, at: Date.now() });
    await chrome.storage.local.set({ captures: captures.slice(0, MAX_CAPTURES) });
  });
}

const SCRIPT_IDS = ['st-page', 'st-bridge'];

async function syncContentScripts() {
  const cfg = await loadConfig();
  const registered = await chrome.scripting.getRegisteredContentScripts({ ids: SCRIPT_IDS });
  if (registered.length) await chrome.scripting.unregisterContentScripts({ ids: registered.map(r => r.id) });
  if (!cfg.origin) return;

  const pattern = cfg.origin.replace(/\/+$/, '') + '/*';
  if (!(await chrome.permissions.contains({ origins: [pattern] }))) return;

  await chrome.scripting.registerContentScripts([
    { id: 'st-page',   matches: [pattern], js: ['injected.js'], runAt: 'document_start', world: 'MAIN', allFrames: true },
    { id: 'st-bridge', matches: [pattern], js: ['bridge.js'],   runAt: 'document_start', allFrames: true },
  ]);
}

chrome.runtime.onInstalled.addListener(() => {
  syncContentScripts();
  if (chrome.runtime.getManifest().options_page) {
    loadConfig().then(cfg => { if (!cfg.origin) chrome.runtime.openOptionsPage(); });
  }
});
chrome.permissions.onAdded.addListener(syncContentScripts);
chrome.permissions.onRemoved.addListener(syncContentScripts);
chrome.storage.onChanged.addListener((changes) => {
  if (changes.config) {
    const o = changes.config.oldValue || {}, n = changes.config.newValue || {};
    if (o.origin !== n.origin) syncContentScripts();
  }
});
