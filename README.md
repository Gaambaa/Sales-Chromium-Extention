# Sales Timer — Chromium Extension

Extensión de Chromium (Manifest V3) para negocios que venden **sesiones de tiempo
limitado**: alquiler por horas, salas de juego, áreas de experiencias, parqueaderos,
karaoke, canchas, etc. Detecta la venta directamente en tu aplicación web, arranca
un temporizador por la duración comprada y **avisa por voz al cliente** cuando le
quedan 10 minutos y de nuevo cuando su tiempo termina.

La voz usa el TTS de Google Translate (voz natural, MP3) reproducida desde un
documento *offscreen*, así que funciona sin tener una pestaña abierta. Mientras suena
el aviso, silencia el audio de las demás pestañas y luego lo restaura.

## Cómo funciona

1. `content.js` inyecta `injected.js` en la página de tu sistema de ventas.
2. `injected.js` engancha `fetch` y `XMLHttpRequest` y detecta el POST de venta (por
   la ruta `SALE_PATH`), leyendo los IDs de producto y la nota/nombre de la venta.
3. `background.js` mapea cada ID de producto a una duración y programa las alarmas.
4. Al saltar la alarma, reproduce el aviso de voz.

## Configuración (obligatoria antes de usar)

La extensión viene con valores **placeholder**. Edita estos archivos con los datos de
tu propio sitio:

1. **`manifest.json`** — reemplaza `https://tu-dominio.example.com/*` (aparece en
   `host_permissions`, `content_scripts.matches` y `web_accessible_resources`) por el
   dominio de tu aplicación.
2. **`injected.js`** — cambia `SALE_PATH` (`/tu-endpoint/de-venta`) por la ruta del
   endpoint que procesa la venta en tu sitio. El código espera un POST con campos
   `ids[]` (IDs de producto) y `sale_note` (nombre/nota); ajústalos si tu app usa
   otros nombres.
3. **`background.js`** — en `PRODUCT_DURATIONS`, reemplaza los UUID placeholder por los
   IDs reales de tus productos y su duración en minutos.

## Instalar

1. Abre `chrome://extensions`.
2. Activa **Modo de desarrollador**.
3. **Cargar descomprimida** → selecciona esta carpeta.

## Funciones del popup

- **Cola de voz** — los avisos de los temporizadores y los anuncios manuales pasan por
  una sola cola: suenan de a uno, sin pisarse, y la música de otras pestañas se restaura
  cuando la cola se vacía. Se ve dentro de la lista (filas con 🔊) y puedes quitar un
  ítem pendiente con ✕.
- **⏸ Pausar avisos** — pausa la cola: los avisos se acumulan sin sonar (útil para poner
  música o un anuncio propio sin que un aviso lo interrumpa). Al reanudar suenan los
  pendientes en orden.
- **📢 Anuncio** — reproduce un anuncio de voz a partir de una plantilla, sin entrar a
  Google Translate. Las plantillas se crean en el gestor ("Plantillas") y pueden incluir
  el marcador `{}` donde se inserta el nombre del cliente/niño/familia. El anuncio salta
  al frente de la cola (suena enseguida) sin cortar lo que ya esté sonando.

## Botones de prueba (popup)

- **Test 1h / Test 2h** — crea un temporizador de prueba (2 min reales, aviso al minuto).
- **Test Combo** — simula una venta combinada (1h + 2h) por la misma ruta que una
  venta real; debe crear 2 temporizadores.
- **Limpiar todo** — borra todos los temporizadores.

---

# Sales Timer — Chromium Extension (English)

A Chromium extension (Manifest V3) for businesses that sell **time-limited sessions**:
hourly rentals, game rooms, experience zones, parking, karaoke, courts, and so on. It
detects the sale directly in your web app, starts a timer for the purchased duration,
and **announces by voice to the customer** when 10 minutes are left and again when the
time is up.

Voice uses Google Translate TTS (natural MP3 voice) played from an *offscreen* document,
so it works without an open tab. While the announcement plays it mutes other tabs and
restores them afterward.

## How it works

1. `content.js` injects `injected.js` into your sales system's page.
2. `injected.js` hooks `fetch` and `XMLHttpRequest` and detects the sale POST (by the
   `SALE_PATH` route), reading the product IDs and the sale note/name.
3. `background.js` maps each product ID to a duration and schedules the alarms.
4. When an alarm fires, it plays the voice announcement.

## Setup (required before use)

The extension ships with **placeholder** values. Edit these files with your own data:

1. **`manifest.json`** — replace `https://tu-dominio.example.com/*` (in
   `host_permissions`, `content_scripts.matches`, and `web_accessible_resources`) with
   your app's domain.
2. **`injected.js`** — change `SALE_PATH` (`/tu-endpoint/de-venta`) to your site's sale
   endpoint path. The code expects a POST with `ids[]` (product IDs) and `sale_note`
   (name/note) fields; adjust them if your app uses other names.
3. **`background.js`** — in `PRODUCT_DURATIONS`, replace the placeholder UUIDs with your
   real product IDs and their duration in minutes.

## Install

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. **Load unpacked** → select this folder.

## Popup features

- **Voice queue** — timer warnings and manual announcements share a single queue: they
  play one at a time without overlapping, and other tabs' audio is restored once the
  queue empties. It shows inside the list (rows with 🔊) and you can remove a pending
  item with ✕.
- **⏸ Pause warnings** — pauses the queue: warnings pile up without playing (handy for
  playing music or your own announcement without a warning cutting in). On resume the
  pending ones play in order.
- **📢 Announcement** — plays a voice announcement from a template, without opening
  Google Translate. Templates are created in the manager ("Plantillas") and may include
  the `{}` marker where the customer/child/family name is inserted. The announcement
  jumps to the front of the queue (plays right away) without cutting off whatever is
  already playing.

## Test buttons (popup)

- **Test 1h / Test 2h** — creates a test timer (2 real minutes, warning at 1 min).
- **Test Combo** — simulates a combined sale (1h + 2h) through the same path as a real
  sale; should create 2 timers.
- **Clear all** — removes all timers.
