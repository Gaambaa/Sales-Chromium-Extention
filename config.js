// Configuración del negocio. Se edita en la página de opciones y se guarda en
// chrome.storage.local ('config'). La usan background, panel y opciones.

const DEFAULT_CONFIG = {
  // Sistema de ventas
  origin:    '',          // ej: https://ventas.minegocio.com
  salePath:  '',          // ej: /ventas/guardar  (ruta del POST que registra la venta)
  saleMethod: 'POST',
  idsField:  'ids[]',     // campo del cuerpo con los IDs de producto
  nameField: 'sale_note', // campo con el nombre/nota del cliente

  // Productos con tiempo: [{ id, label, minutes }]
  products: [],

  // Tiempos (minutos)
  startOffsetMin: 5,      // el tiempo arranca N min después de la venta
  warnBeforeMin:  10,     // aviso N min antes de vencer
  extendMin:      60,     // lo que suma el botón "+" de cada temporizador

  // Horario de cierre (opcional)
  closing: {
    enabled:   false,
    lateStart: '20:00',   // desde esta hora, toda venta vence a la hora de cierre
    lastSale:  '20:15',   // desde esta hora no se extiende y cambia el mensaje final
    close:     '21:00',   // hora de cierre
  },

  // Mensajes de voz. {nombre} = cliente, {min} = minutos del aviso.
  messages: {
    warn:          'Atención {nombre}, les quedan {min} minutos de tiempo',
    expire:        'Atención {nombre}, su tiempo ha terminado. Si desean aumentar su tiempo, por favor acérquense a caja',
    expireClosing: 'Atención {nombre}, su tiempo ha terminado. Gracias por su visita',
  },

  learning: false,        // modo "aprender venta" activo
};

async function loadConfig() {
  const { config = {} } = await chrome.storage.local.get('config');
  return {
    ...DEFAULT_CONFIG,
    ...config,
    closing:  { ...DEFAULT_CONFIG.closing,  ...(config.closing  || {}) },
    messages: { ...DEFAULT_CONFIG.messages, ...(config.messages || {}) },
  };
}

// "HH:MM" de hoy → timestamp
function todayAtStr(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  const d = new Date();
  d.setHours(h || 0, m || 0, 0, 0);
  return d.getTime();
}

function fillMessage(tpl, vars) {
  return String(tpl).replace(/\{(\w+)\}/g, (all, k) => (k in vars ? vars[k] : all));
}
