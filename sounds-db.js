// Sonidos propios (canción de cumpleaños y sonido de "Llamar") guardados en
// IndexedDB de la extensión. Los usan el panel (para guardarlos) y el reproductor.
// Si no hay uno propio, se usa el que trae la extensión.
const SoundsDB = (() => {
  const open = () => new Promise((resolve, reject) => {
    const req = indexedDB.open('sales-timer-sonidos', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('sonidos');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction('sonidos', mode);
      const r = fn(t.objectStore('sonidos'));
      t.oncomplete = () => { db.close(); resolve(r && r.result); };
      t.onerror = () => { db.close(); reject(t.error); };
    });
  };
  return {
    get: (key) => tx('readonly', s => s.get(key)),          // → Blob | undefined
    put: (key, blob) => tx('readwrite', s => s.put(blob, key)),
    remove: (key) => tx('readwrite', s => s.delete(key)),
  };
})();
