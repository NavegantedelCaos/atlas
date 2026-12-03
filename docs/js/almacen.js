// Almacén local del móvil (IndexedDB): viajes y caché de radares.
let db;
function abrir() {
  if (db) return Promise.resolve(db);
  return new Promise((ok, mal) => {
    const r = indexedDB.open('atlas', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('viajes', { keyPath: 'id' });
      d.createObjectStore('kv');
    };
    r.onsuccess = () => { db = r.result; ok(db); };
    r.onerror = () => mal(r.error);
  });
}
function tx(tienda, modo, fn) {
  return abrir().then((d) => new Promise((ok, mal) => {
    const t = d.transaction(tienda, modo), s = t.objectStore(tienda);
    const r = fn(s);
    t.oncomplete = () => ok(r?.result);
    t.onerror = () => mal(t.error);
  }));
}
export const guardarViaje = (v) => tx('viajes', 'readwrite', (s) => s.put(v));
export const leerViajes = () => tx('viajes', 'readonly', (s) => s.getAll());
export const borrarViaje = (id) => tx('viajes', 'readwrite', (s) => s.delete(id));
export const kvLeer = (k) => tx('kv', 'readonly', (s) => s.get(k));
export const kvGuardar = (k, v) => tx('kv', 'readwrite', (s) => s.put(v, k));

// Ajustes en localStorage (con protección por si no está disponible).
const PRED = { pc: '', usuario: '', voz: true, radares: true, autoRegistro: true, modo: 'auto', recientes: [], estiloVoz: 'radio', nombreVoz: '', claveGemini: '', combustible: 'gasoleoA', claveEleven: '', vozEleven: '', nombreVozEleven: '', modeloEleven: 'eleven_multilingual_v2', velEleven: 0.9 };
export function ajustes() {
  try { return { ...PRED, ...JSON.parse(localStorage.getItem('atlas-ajustes') || '{}') }; } catch { return { ...PRED }; }
}
export function guardarAjustes(a) { try { localStorage.setItem('atlas-ajustes', JSON.stringify(a)); } catch {} }
