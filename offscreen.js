// Reproductor de audio de la extensión (documento offscreen).
//
// Reglas:
// - Solo UNA reproducción de la cola a la vez: 'play' detiene lo anterior antes
//   de empezar. Así nunca se encima un aviso con la canción de cumpleaños.
// - Cada reproducción lleva el id del ítem de la cola y avisa 'speak_done' con ese
//   id UNA sola vez. El background ignora un 'speak_done' que no sea del ítem actual.
// - El pitido "Llamar" (beep_now) es aparte: suena encima sin tocar la cola.

let cur = null;   // trabajo en curso: { id, finished, audio }

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.target !== 'offscreen') return;
  if (msg.type === 'play')     play(msg);
  if (msg.type === 'stop')     stop();
  if (msg.type === 'beep_now') playNow(msg.url);
});

// Detiene lo que suene de la cola SIN avisar fin: quien lo detiene (el background
// o una reproducción nueva) ya sabe que terminó.
function stop() {
  if (cur) {
    cur.finished = true;
    if (cur.audio) {
      try { cur.audio.onended = cur.audio.onerror = null; cur.audio.pause(); cur.audio.src = ''; } catch (_) {}
    }
    cur = null;
  }
  try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (_) {}
}

function finish(job) {
  if (job.finished) return;
  job.finished = true;
  if (cur === job) cur = null;
  chrome.runtime.sendMessage({ type: 'speak_done', id: job.id });
}

function play(msg) {
  stop();
  const job = { id: msg.id, finished: false, audio: null };
  cur = job;
  if (msg.url) playFile(job, msg.url);
  else         playText(job, msg.text || '');
}

// Archivo empaquetado (ej: sounds/cumpleanos.mp3). Volumen 50%.
function playFile(job, url) {
  try {
    const audio = new Audio(url);
    audio.volume = 0.5;
    job.audio = audio;
    audio.onended = () => finish(job);
    audio.onerror = () => finish(job);
    audio.play().catch(() => finish(job));
  } catch (_) {
    finish(job);
  }
}

// Pitido "Llamar": suena YA, por encima de todo, sin tocar la cola. Vol 50%.
function playNow(url) {
  try {
    const audio = new Audio(url);
    audio.volume = 0.5;
    audio.play().catch(() => {});
  } catch (_) { /* si falla, no pasa nada */ }
}

// ── Voz ───────────────────────────────────────────────────────────────────────
// Google Translate TTS (voz natural, MP3, sin API key). Acepta ~200 caracteres por
// petición, así que el texto se parte en trozos y se reproducen seguidos. Si un
// trozo falla, el resto se dice con la voz del sistema (una sola vez).

const TTS_MAX = 180;

function ttsUrl(text) {
  return 'https://translate.google.com/translate_tts'
       + '?ie=UTF-8&client=tw-ob&tl=es&q=' + encodeURIComponent(text);
}

// Parte en frases (. , ; : ! ?) y junta trozos hasta TTS_MAX; una frase más larga
// se parte por palabras.
function splitText(text) {
  const parts = text.replace(/\s+/g, ' ').trim().match(/[^.,;:!?]+[.,;:!?]*/g) || [];
  const chunks = [];
  let buf = '';
  const push = (s) => {
    s = s.trim();
    if (!s) return;
    if ((buf + ' ' + s).trim().length <= TTS_MAX) { buf = (buf + ' ' + s).trim(); return; }
    if (buf) chunks.push(buf);
    buf = '';
    if (s.length <= TTS_MAX) { buf = s; return; }
    for (const w of s.split(' ')) {
      if ((buf + ' ' + w).trim().length > TTS_MAX && buf) { chunks.push(buf); buf = ''; }
      buf = (buf + ' ' + w).trim();
    }
  };
  parts.forEach(push);
  if (buf) chunks.push(buf);
  return chunks;
}

function playText(job, text) {
  const chunks = splitText(text);
  let i = 0;

  const next = () => {
    if (job.finished) return;
    if (i >= chunks.length) { finish(job); return; }

    const audio = new Audio(ttsUrl(chunks[i]));
    let failed = false;
    const fail = () => {
      if (failed || job.finished) return;
      failed = true;
      try { audio.onended = audio.onerror = null; audio.pause(); } catch (_) {}
      systemVoice(job, chunks.slice(i).join(' '));
    };

    audio.volume = 1;
    job.audio = audio;
    audio.onended = () => { if (failed) return; i++; next(); };
    audio.onerror = fail;
    audio.play().catch(fail);
  };

  try { next(); } catch (_) { systemVoice(job, text); }
}

// Voz del sistema (Web Speech). Más robótica pero siempre habla.
function systemVoice(job, text) {
  const synth = window.speechSynthesis;
  if (!synth || job.finished) { finish(job); return; }
  synth.cancel();

  const utt  = new SpeechSynthesisUtterance(text);
  utt.lang   = 'es-BO';
  utt.rate   = 0.9;
  utt.volume = 1;
  utt.onend   = () => finish(job);
  utt.onerror = () => finish(job);

  function go() {
    if (job.finished) return;
    const voices = synth.getVoices();
    const voice  = voices.find(v => v.lang === 'es-BO')
                || voices.find(v => v.lang === 'es-ES')
                || voices.find(v => v.lang.startsWith('es'));
    if (voice) utt.voice = voice;
    synth.speak(utt);
  }

  if (synth.getVoices().length > 0) go();
  else synth.addEventListener('voiceschanged', go, { once: true });
}
