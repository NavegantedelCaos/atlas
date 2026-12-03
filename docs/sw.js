// ATLAS · trabajador de servicio: la app abre sin cobertura; las teselas vistas quedan en caché.
const VERSION = 'atlas-0.18.0';
const APP = ['./', 'index.html', 'estilo.css', 'manifest.webmanifest', 'iconos/icono.svg', 'iconos/icono-192.png',
  'js/app.js', 'js/mapa.js', 'js/ruta.js', 'js/geo.js', 'js/radares.js', 'js/radares-nucleo.mjs', 'js/registro.js', 'js/almacen.js', 'js/voz.js', 'js/voz-clips.mjs',
  'datos/radares-es.json',
  'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', 'vendor/capacitor-core.js', 'js/nativo.js', 'js/enlace.js', 'js/pie.js', 'js/coords.js', 'js/actualizar.js', 'js/asistente.js', 'js/sitios.js', 'js/voz-eleven.js',
  'js/tiempo.js', 'js/capas/indice.js', 'js/capas/meteo.js', 'js/capas/situacion.js', 'js/capas/trafico.js', 'js/capas/fondo.js', 'datos/zonas-avisos-es.json', 'js/capas.js'];
const TESELAS = 'atlas-teselas';
const MAX_TESELAS = 4000;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then(async (c) => {
    await c.addAll(APP);
    // Frases grabadas de la voz de radio (si las hay), para que funcionen sin cobertura.
    try {
      const r = await fetch('voz/radio/lista.json');
      if (r.ok) { const { frases = [] } = await r.clone().json(); await c.put('voz/radio/lista.json', r); await c.addAll(frases.map((f) => `voz/radio/${f}.mp3`)); }
    } catch {}
  }).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION && k !== TESELAS).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Teselas, fuentes del mapa y tipografías: caché primero.
  if (u.host === 'tiles.openfreemap.org' || u.host === 'fonts.gstatic.com' || u.host === 'fonts.googleapis.com') {
    e.respondWith(caches.open(TESELAS).then(async (c) => {
      const hit = await c.match(e.request);
      const red = fetch(e.request).then((r) => { if (r.ok) { c.put(e.request, r.clone()); recortar(c); } return r; }).catch(() => hit);
      return hit && u.pathname !== '/planet' ? hit : red;
    }));
    return;
  }
  // La app: red primero (para recibir mejoras) y caché si no hay conexión.
  if (u.origin === location.origin || u.host === 'unpkg.com') {
    e.respondWith(fetch(e.request).then((r) => {
      if (r.ok) caches.open(VERSION).then((c) => c.put(e.request, r.clone()));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true })));
  }
});

let recortando = false;
async function recortar(c) {
  if (recortando) return; recortando = true;
  try { const ks = await c.keys(); for (let i = 0; i < ks.length - MAX_TESELAS; i++) await c.delete(ks[i]); } finally { recortando = false; }
}
