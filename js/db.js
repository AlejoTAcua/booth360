// IndexedDB: assets (música, imágenes, clip de prueba) y videos (galería).
const DB_NAME = 'booth360';
const DB_VER = 1;
let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('assets')) {
        const s = db.createObjectStore('assets', { keyPath: 'id' });
        s.createIndex('kind', 'kind');
      }
      if (!db.objectStoreNames.contains('videos')) {
        const s = db.createObjectStore('videos', { keyPath: 'id' });
        s.createIndex('created', 'created');
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => { dbPromise = null; };
      db.onversionchange = () => { try { db.close(); } catch (e) { /* */ } dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

function tx(store, mode, fn, retry = true) {
  return open().then(db => new Promise((resolve, reject) => {
    let t;
    try { t = db.transaction(store, mode); } catch (e) {
      // La conexión quedó cerrada (iOS la corta en segundo plano): se reabre una vez y se reintenta.
      dbPromise = null;
      if (retry && e && e.name === 'InvalidStateError') return resolve(tx(store, mode, fn, false));
      return reject(e);
    }
    const s = t.objectStore(store);
    const r = fn(s);
    t.oncomplete = () => resolve(r && r.result !== undefined ? r.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

export const db = {
  // Cuántas veces se escribió en cada lugar desde que se abrió la app. Quien tiene una lista en memoria (la galería)
  // sabe con esto si sigue al día, sin volver a leer todo del teléfono.
  rev: { assets: 0, videos: 0 },
  uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); },
  put(store, obj) { return tx(store, 'readwrite', s => s.put(obj)).finally(() => { db.rev[store]++; }); },
  get(store, id) { return tx(store, 'readonly', s => s.get(id)); },
  del(store, id) { return tx(store, 'readwrite', s => s.delete(id)).finally(() => { db.rev[store]++; }); },
  all(store) { return tx(store, 'readonly', s => s.getAll()); },
  // (por el índice: así, para traer las miniaturas, no se leen también todas las canciones)
  byKind(kind) {
    return tx('assets', 'readonly', s => (s.indexNames.contains('kind') ? s.index('kind').getAll(kind) : s.getAll()))
      .then(list => (list || []).filter(a => a.kind === kind));
  },
  async usage() {
    if (navigator.storage && navigator.storage.estimate) {
      try { return await navigator.storage.estimate(); } catch (e) { /* ignore */ }
    }
    return null;
  },
  async persist() {
    if (navigator.storage && navigator.storage.persist) {
      try { return await navigator.storage.persist(); } catch (e) { return false; }
    }
    return false;
  }
};
