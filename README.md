# Manillas Timer

Extensión de Chrome (Manifest V3) que intercepta ventas de "manillas" (pulseras de
tiempo) en una aplicación web y crea temporizadores con avisos de voz: avisa 10
minutos antes de que se acabe el tiempo y de nuevo al terminar.

La voz usa el TTS de Google Translate (voz natural, MP3) y se reproduce desde un
documento *offscreen*, así que no depende de que haya una pestaña abierta. Mientras
suena el aviso, silencia el audio de las demás pestañas y luego lo restaura.

## Cómo funciona

1. `content.js` inyecta `injected.js` en la página.
2. `injected.js` engancha `fetch` y `XMLHttpRequest` y detecta el POST de venta
   (por la ruta `SALE_PATH`), leyendo los IDs de producto y la nota de venta.
3. `background.js` mapea cada ID de producto a una duración y crea las alarmas.
4. Al saltar la alarma, reproduce el aviso de voz.

## Configuración (obligatoria antes de usar)

La extensión viene con valores **placeholder**. Edita estos archivos con los datos
de tu propio sitio:

1. **`manifest.json`** — reemplaza `https://tu-dominio.example.com/*` (aparece en
   `host_permissions`, `content_scripts.matches` y `web_accessible_resources`) por
   el dominio de tu aplicación.
2. **`injected.js`** — cambia `SALE_PATH` (`/tu-endpoint/de-venta`) por la ruta del
   endpoint que procesa la venta en tu sitio. El código espera un POST con campos
   `ids[]` (IDs de producto) y `sale_note` (nombre/nota); ajústalos si tu app usa
   otros nombres.
3. **`background.js`** — en `MANILLA_DURATIONS`, reemplaza los UUID placeholder por
   los IDs reales de tus productos y su duración en minutos.

## Instalar

1. Abre `chrome://extensions`.
2. Activa **Modo de desarrollador**.
3. **Cargar descomprimida** → selecciona esta carpeta.

## Botones de prueba (popup)

- **Test 1h / Test 2h** — crea un timer de prueba (2 min reales, aviso al minuto).
- **Test Combo** — simula una venta combo (1h + 2h) por la misma ruta que una venta
  real (`new_sale`); debe crear 2 temporizadores.
- **Limpiar todo** — borra todos los temporizadores.
- **Probar voz ahora** — prueba el TTS directamente.
