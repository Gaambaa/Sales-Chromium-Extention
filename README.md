# Sales Timer — Chromium Extension

[English below](#sales-timer--chromium-extension-english)

Extensión de Chromium (Manifest V3) para negocios que venden **tiempo**: parques de
juegos, salas de juego, alquiler por horas, karaoke, canchas, parqueos. Detecta la
venta en tu sistema web, arranca un temporizador por el tiempo comprado y **avisa por
voz al cliente** cuando le quedan pocos minutos y cuando se le acaba el tiempo.

Funciona con casi cualquier sistema de ventas web, sin tocar código: le enseñas cuál
es la venta haciendo una venta de prueba.

## Instalar

1. Descarga o clona este repo.
2. Abre `chrome://extensions` y activa **Modo de desarrollador**.
3. **Cargar descomprimida** → elige esta carpeta. Se abre la página de **Opciones**.

Necesita Chrome (o Edge, Brave…) 116 o superior.

## Configurar (página de Opciones)

1. **Sistema de ventas**: escribe la dirección de tu sistema
   (ej. `https://ventas.minegocio.com`) y pulsa **Conectar**. Chrome pide permiso solo
   para ese sitio.
2. **Detectar la venta**: pulsa **Aprender venta**, recarga la pestaña de tu sistema y
   haz una venta. La extensión muestra los envíos que hizo la página; pulsa **Esta es la
   venta** en el correcto. Adivina sola el campo de los IDs de producto y el del nombre
   del cliente; puedes corregirlos.
3. **Productos con tiempo**: los IDs que llegaron en la venta de prueba aparecen como
   sugerencias; agrégalos y pon los minutos de cada uno.
4. **Tiempos**: cuántos minutos después de la venta arranca el tiempo, cuánto antes de
   vencer se avisa y cuánto suma el botón de extender.
5. **Horario de cierre** (opcional): desde qué hora todo vence al cierre, la última hora
   para vender o extender y la hora de cierre.
6. **Mensajes de voz**: los textos de los avisos, con `{nombre}` y `{min}`. El botón ▶
   los prueba.

La venta se detecta en los envíos `fetch` y `XMLHttpRequest` del sistema (formulario,
`multipart` o JSON). El temporizador se crea **solo si el servidor acepta la venta**:
si responde con error (400 o más), no arranca.

## Popup

| Control | Qué hace |
|---|---|
| **+1h** (en cada temporizador) | Extiende el tiempo. Suma **desde la hora en que venció, no desde ahora**: si venció a las 19:00 y pagan a las 19:20, el nuevo final es 20:00. El rato que se quedaron jugando cuenta. El monto se configura. |
| ✏️ | Corrige el nombre del cliente. Los avisos que faltan usan el nombre nuevo. |
| ✕ | Borra el temporizador. |
| ⏹ | Corta lo que está sonando y pasa al siguiente. |
| ⏸ Pausar avisos | Los avisos se acumulan sin sonar y la música vuelve. El ícono parpadea naranja con el número de pendientes. |
| ➕ Agregar manual | Para ventas fuera del sistema o para reponer una: nombre, hora de inicio (vacía = ahora) y un botón por cada duración de tus productos. |
| 📢 Anunciar | Anuncio desde una plantilla. Usa `{}` donde va el nombre; si la plantilla lo lleva, pide el nombre antes de anunciar. |
| 🎂 / 📣 Sonidos rápidos | Opcionales: pon `cumpleanos.mp3` y/o `pitido.mp3` en `sounds/` (ver `sounds/LEEME.txt`). |
| ✕ Limpiar vencidos | Borra solo los vencidos. |
| 🔊 Probar voz | Dice el aviso de prueba por la misma cola. |

## Cómo suena

- **Un solo audio a la vez.** Avisos, anuncios y canciones pasan por una cola. Los
  anuncios y canciones van delante de los avisos automáticos, en el orden en que se
  pidieron, sin cortar lo que ya está sonando. El pitido 📣 es la excepción: suena al
  instante.
- Mientras suena, se silencian las demás pestañas con audio (YouTube, Spotify…), y se
  devuelven al vaciarse la cola o al pausarla.
- Voz: Google Translate TTS (natural, sin API key). Los textos largos se dicen en
  partes. Si Google no responde, usa la voz del sistema.
- Si un audio se cuelga, se corta solo y sigue la cola. El estado vive en
  `chrome.storage`, así que sobrevive a que Chrome duerma el service worker y a un
  reinicio del navegador.

## Archivos

| Archivo | Rol |
|---|---|
| `manifest.json` | Permisos. El acceso al sistema de ventas es opcional y se pide desde Opciones. |
| `config.js` | Valores por defecto y lectura de la configuración. |
| `background.js` | Temporizadores, alarmas, cola de voz, registro de los scripts de captura. |
| `injected.js` | Corre en la página del sistema (`world: MAIN`): engancha `fetch`/XHR. |
| `bridge.js` | Content script aislado: reconoce la venta o la guarda en modo aprender. |
| `offscreen.js` | Reproductor de audio (voz y sonidos). |
| `popup.*`, `options.*` | Interfaz. |

---

# Sales Timer — Chromium Extension (English)

A Chromium extension (Manifest V3) for businesses that sell **time**: play parks, game
rooms, hourly rentals, karaoke, courts, parking. It detects the sale in your web-based
POS, starts a timer for the purchased time and **announces by voice** to the customer
when a few minutes are left and when time is up.

Works with almost any web POS without code changes: you teach it which request is the
sale by making a test sale.

## Install

1. Download or clone this repo.
2. Open `chrome://extensions` and enable **Developer mode**.
3. **Load unpacked** → pick this folder. The **Options** page opens.

Requires Chrome (or Edge, Brave…) 116+.

## Setup (Options page)

1. **Sales system**: enter your POS address and click **Connect**. Chrome asks for
   permission for that site only.
2. **Detect the sale**: click **Learn sale**, reload your POS tab and make a sale. The
   requests the page sent are listed; click **This is the sale** on the right one. It
   guesses the product-ID field and the customer-name field; you can edit them.
3. **Timed products**: IDs seen in the test sale are suggested; add them and set minutes.
4. **Times**: start delay after the sale, warning lead time, and how much the extend
   button adds.
5. **Closing hours** (optional): from what time everything ends at closing, the last time
   to sell or extend, and closing time.
6. **Voice messages**: announcement texts with `{nombre}` (name) and `{min}` (minutes).

Sales are detected in the POS's `fetch` and `XMLHttpRequest` calls (form, multipart or
JSON). A timer is created **only if the server accepts the sale** (status below 400).

## Popup

- **+1h** on each timer extends it **from the previous end time, not from now**: if it
  ended at 19:00 and they pay at 19:20, the new end is 20:00. The amount is configurable.
- ✏️ rename · ✕ delete · ⏹ stop current audio · ⏸ pause announcements (other tabs'
  audio comes back while paused; the icon blinks orange).
- **Add manually**: name, optional start time, one button per product duration.
- **Announce**: from templates with `{}` for the name; asks for the name if needed.
- **Quick sounds** (optional): drop `cumpleanos.mp3` and/or `pitido.mp3` in `sounds/`.

## Audio

One audio at a time through a single queue; announcements and songs go ahead of
automatic warnings in request order, without cutting what is playing (the 📣 beep is
the exception). Other audible tabs are muted while it plays. Voice is Google Translate
TTS, split into parts for long texts, with the system voice as fallback. A stuck audio is
cut automatically. Queue state lives in `chrome.storage`, so it survives the service
worker being suspended and browser restarts.
