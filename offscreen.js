chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'speak' && msg.target === 'offscreen') playTTS(msg.text);
});

// URL del MP3 de Google Translate TTS (voz natural es, sin API key).
// Límite ~200 caracteres por petición — las frases son cortas.
function ttsUrl(text) {
  return 'https://translate.google.com/translate_tts'
       + '?ie=UTF-8&client=tw-ob&tl=es&q=' + encodeURIComponent(text);
}

function done() {
  chrome.runtime.sendMessage({ type: 'speak_done' });
}

function playTTS(text) {
  try {
    const audio = new Audio(ttsUrl(text));
    audio.volume = 1;
    audio.onended = done;
    audio.onerror = () => systemVoice(text);
    audio.play().catch(() => systemVoice(text));
  } catch (_) {
    systemVoice(text);
  }
}

// Fallback: voz del sistema (Web Speech / SAPI). Más robótica pero siempre habla.
function systemVoice(text) {
  const synth = window.speechSynthesis;
  if (!synth) return;
  synth.cancel();

  const utt  = new SpeechSynthesisUtterance(text);
  utt.lang   = 'es-BO';
  utt.rate   = 0.9;
  utt.volume = 1;
  utt.onend  = done;
  utt.onerror = done;

  function go() {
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
