// ATLAS · modo A PIE táctico.
// Vista de águila (cenital, zoom que se acerca solo al llegar a un giro) o vista 3D esquemática,
// cono de visión con la brújula, waypoints numerados WP1, WP2… con distancia y rumbo, y avisos por
// vibración con patrones distintos para izquierda y derecha. Usa las paletas táctica (verde) y nocturna (roja).
import { distancia, rumbo } from './geo.js';
import { PALETAS } from './mapa.js';

// ───────────────── Vibración
// Izquierda: tres toques cortos. Derecha: dos largos. Media vuelta: uno largo y dos cortos.
export const PATRONES = {
  izq: [70, 90, 70, 90, 70],
  dcha: [280, 140, 280],
  vuelta: [450, 120, 70, 120, 70],
  llegada: [700],
  desvio: [90, 60, 90, 60, 90, 60, 90],
};
export function vibrar(tipo, veces = 1) {
  const p = PATRONES[tipo];
  if (!p || !('vibrate' in navigator)) return;
  let patron = p;
  for (let i = 1; i < veces; i++) patron = [...patron, 500, ...p]; // «ahora»: el patrón dos veces
  try { navigator.vibrate(patron); } catch {}
}
// Lado de la maniobra (para elegir el patrón). Recto o sin giro: nada.
export function lado(paso) {
  const m = paso?.maneuver?.modifier || '';
  if (paso?.maneuver?.type === 'arrive') return 'llegada';
  if (m === 'uturn') return 'vuelta';
  if (/left/.test(m)) return 'izq';
  if (/right/.test(m)) return 'dcha';
  return null;
}

// ───────────────── Waypoints: cada giro real de la ruta es un WP numerado; el último es el objetivo.
export function waypoints(ruta) {
  const lista = [];
  ruta.pasos.forEach((p, i) => {
    if (p.menor || p.maneuver.type === 'depart') return;
    const fin = p.maneuver.type === 'arrive' && p.parada == null;
    lista.push({ indice: i, n: lista.length + 1, coords: p.maneuver.location, fin, inicio: p.inicio,
      parada: p.parada != null ? (p.paradaRef?.nombre || 'PARADA').toUpperCase().slice(0, 14) : null });
  });
  lista.forEach((w) => (w.nombre = w.fin ? 'OBJ' : w.parada || `WP${w.n}`));
  return lista;
}
export function geojsonWaypoints(lista, activo) {
  return { type: 'FeatureCollection', features: lista.map((w) => ({ type: 'Feature',
    properties: { nombre: w.nombre, activo: w.indice === activo, hecho: w.indice < activo },
    geometry: { type: 'Point', coordinates: w.coords } })) };
}
// Rumbo en grados (000°) y punto cardinal desde la posición al waypoint.
const CARD = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
export function azimut(desde, hasta) {
  const g = rumbo(desde, hasta);
  return { grados: String(Math.round(g) % 360).padStart(3, '0') + '°', cardinal: CARD[Math.round(g / 45) % 8], valor: g };
}

// ───────────────── Brújula (para el cono de visión cuando vas parado o despacio)
let brujula = null, escuchando = false;
function alGirar(e) {
  let h = null;
  if (typeof e.webkitCompassHeading === 'number') h = e.webkitCompassHeading; // iOS
  else if (e.absolute && typeof e.alpha === 'number') h = 360 - e.alpha;
  if (h == null) return;
  const pantalla = (screen.orientation && screen.orientation.angle) || 0;
  h = (h + pantalla + 360) % 360;
  // Suavizado (evita que el cono tiemble).
  if (brujula == null) brujula = h;
  else { const d = ((h - brujula + 540) % 360) - 180; brujula = (brujula + d * 0.25 + 360) % 360; }
}
export function activarBrujula() {
  if (escuchando) return; escuchando = true;
  if ('ondeviceorientationabsolute' in window) addEventListener('deviceorientationabsolute', alGirar);
  else addEventListener('deviceorientation', alGirar);
}
export function pararBrujula() {
  escuchando = false; brujula = null;
  removeEventListener('deviceorientationabsolute', alGirar); removeEventListener('deviceorientation', alGirar);
}
// Rumbo para el cono: brújula si la hay; si no, el del GPS.
export const rumboVista = (rumboGps, vel) => (vel > 1.8 && rumboGps != null) ? rumboGps : (brujula ?? rumboGps);

// ───────────────── Marcador: punto con cono de visión
export const MARCADOR_PIE = `<svg viewBox="0 0 64 64"><defs><radialGradient id="cono-g" cx="32" cy="32" r="30" gradientUnits="userSpaceOnUse">
<stop offset="0" stop-color="currentColor" stop-opacity="0.55"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></radialGradient></defs>
<path d="M32 32 L17 4 A30 30 0 0 1 47 4 Z" fill="url(#cono-g)"/>
<circle cx="32" cy="32" r="6.5" fill="currentColor" stroke="#000" stroke-width="2"/>
<circle cx="32" cy="32" r="11" fill="none" stroke="currentColor" stroke-width="1" stroke-dasharray="2 3"/></svg>`;

// ───────────────── Capas del mapa (se vuelven a poner al cambiar de estilo)
export function capas(map, modo) {
  const p = PALETAS[modo] || PALETAS.tactico;
  capasPuntos(map, modo); // rastro a pie, BASE y COCHE
  const vacio = { type: 'FeatureCollection', features: [] };
  map.__anchoRuta = map.getPaintProperty('ruta', 'line-width'); map.__anchoBorde = map.getPaintProperty('ruta-borde', 'line-width');
  if (map.__pie) rutaFina(map, true);
  for (const id of ['waypoints', 'linea-wp']) {
    if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: map.__datos?.[id] || vacio });
  }
  // Edificios 3D esquemáticos: bloques en tono plano, sin texturas (solo se ven en la vista 3D).
  if (map.getSource('osm') && !map.getLayer('edificios-3d')) {
    map.addLayer({ id: 'edificios-3d', type: 'fill-extrusion', source: 'osm', 'source-layer': 'building', minzoom: 14,
      layout: { visibility: map.__vista3d ? 'visible' : 'none' },
      paint: { 'fill-extrusion-color': p.edificioBorde, 'fill-extrusion-opacity': 0.55,
        'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8],
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0] } }, 'ruta-borde');
  }
  // Línea de rumbo directa al waypoint activo (discontinua).
  map.addLayer({ id: 'linea-wp', type: 'line', source: 'linea-wp',
    paint: { 'line-color': p.ruta, 'line-opacity': 0.5, 'line-width': 1.2, 'line-dasharray': [2, 3] } });
  // Waypoints: balizas que miran a la pantalla (en 3D parecen flotar).
  map.addLayer({ id: 'waypoints', type: 'circle', source: 'waypoints',
    paint: { 'circle-radius': ['case', ['get', 'activo'], 9, 6], 'circle-color': p.fondo,
      'circle-stroke-color': ['case', ['get', 'hecho'], p.texto, p.ruta], 'circle-stroke-width': ['case', ['get', 'activo'], 3, 1.6],
      'circle-opacity': ['case', ['get', 'hecho'], 0.4, 1], 'circle-stroke-opacity': ['case', ['get', 'hecho'], 0.4, 1],
      'circle-pitch-alignment': 'viewport' } });
  map.addLayer({ id: 'waypoints-nombre', type: 'symbol', source: 'waypoints',
    layout: { 'text-field': ['get', 'nombre'], 'text-font': ['Noto Sans Bold'], 'text-size': ['case', ['get', 'activo'], 14, 11],
      'text-offset': [0, -1.5], 'text-allow-overlap': true, 'text-ignore-placement': true, 'text-letter-spacing': 0.12,
      'text-pitch-alignment': 'viewport', 'text-rotation-alignment': 'viewport' },
    paint: { 'text-color': ['case', ['get', 'hecho'], p.texto, p.textoFuerte], 'text-halo-color': p.halo, 'text-halo-width': 2 } });
}

// A pie la ruta se dibuja más fina (con zoom 17–19 la del coche taparía la calle).
const fino = (base) => ['interpolate', ['exponential', 1.5], ['zoom'], 12, base, 16, base * 2.2, 19, base * 4];
export function rutaFina(map, si) {
  map.__pie = si;
  if (!map.getLayer('ruta')) return;
  map.setPaintProperty('ruta', 'line-width', si ? fino(1.6) : map.__anchoRuta);
  map.setPaintProperty('ruta-borde', 'line-width', si ? fino(3.4) : map.__anchoBorde);
}

export function ponerVista3d(map, si) {
  map.__vista3d = si;
  if (map.getLayer('edificios-3d')) map.setLayoutProperty('edificios-3d', 'visibility', si ? 'visible' : 'none');
}

// ───────────────── Cámara
// Águila: cenital, el cono indica hacia dónde miras; el zoom se acerca solo en los últimos 60 m antes
// de un giro. Respeta la orientación elegida con la brújula del mapa (rumbo / norte / libre).
// 3D: cámara inclinada detrás de ti, mirando hacia donde miras.
export function vista({ pos, orientacion, bearingMapa, rumbo: r, hastaGiro, vista3d, navegando }) {
  const alto = window.innerHeight;
  const cerca = hastaGiro == null ? 0 : Math.max(0, Math.min(1, 1 - (hastaGiro - 10) / 50));
  const bearing = orientacion === 'norte' ? 0 : orientacion === 'libre' ? bearingMapa : (r ?? bearingMapa);
  if (vista3d) return { center: pos, zoom: 17.6 + cerca * 0.8, pitch: 60, bearing,
    padding: { top: alto * 0.45, bottom: 90, left: 0, right: 0 } };
  return { center: pos, zoom: 17.2 + cerca * 1.8, pitch: 0, bearing,
    padding: { top: navegando ? alto * 0.18 : 40, bottom: 90, left: 0, right: 0 } };
}

// Distancias de aviso a pie: lejos (150 m, solo en tramos largos), cerca (40 m) y ahora (12 m).
export const UMBRAL = { lejos: 150, cerca: 40, ahora: 12 };

// Línea de rumbo hasta el waypoint activo.
export const lineaWp = (pos, w) => (pos && w)
  ? { type: 'Feature', geometry: { type: 'LineString', coordinates: [pos, w.coords] } }
  : { type: 'FeatureCollection', features: [] };

export { distancia };

// ───────────────── Rastro a pie y cronómetro (se guardan en el móvil: sobreviven a cerrar la app)
const CLAVE = 'atlas-pie';
const estado = (() => {
  try { return { rastro: [], inicio: null, acumulado: 0, pausado: false, ...JSON.parse(localStorage.getItem(CLAVE) || '{}') }; }
  catch { return { rastro: [], inicio: null, acumulado: 0, pausado: false }; }
})();
let sinGuardar = 0;
function guardar() { try { localStorage.setItem(CLAVE, JSON.stringify(estado)); } catch {} sinGuardar = 0; }

// Añade un punto al rastro si te has movido más de 6 m (y con buena precisión). Arranca el cronómetro.
export function anotar(p, t, precisionGps) {
  if (precisionGps > 35) return false;
  if (!estado.pausado && estado.inicio == null) { estado.inicio = t; guardar(); }
  const u = estado.rastro[estado.rastro.length - 1];
  if (u && distancia([u[0], u[1]], p) < 6) return false;
  estado.rastro.push([+p[0].toFixed(6), +p[1].toFixed(6), t]);
  if (estado.rastro.length > 5000) estado.rastro.splice(0, estado.rastro.length - 5000);
  if (++sinGuardar >= 5) guardar();
  return true;
}
export const geojsonRastro = () => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: estado.rastro.map((q) => [q[0], q[1]]) } });
export function recorrido() {
  let d = 0; const r = estado.rastro;
  for (let i = 1; i < r.length; i++) d += distancia(r[i - 1], r[i]);
  return d;
}
// Ritmo en segundos por km con lo andado en los últimos ~3 minutos (null si estás parado).
export function ritmo(ahora = Date.now()) {
  const r = estado.rastro; if (r.length < 2) return null;
  let d = 0, i = r.length - 1;
  while (i > 0 && ahora - r[i - 1][2] < 180000) { d += distancia(r[i - 1], r[i]); i--; }
  const seg = (r[r.length - 1][2] - r[i][2]) / 1000;
  if (ahora - r[r.length - 1][2] > 30000 || d < 40 || seg < 20) return null;
  return seg / (d / 1000);
}
export function crono(ahora = Date.now()) {
  return estado.acumulado + (estado.inicio != null && !estado.pausado ? ahora - estado.inicio : 0);
}
export const cronoPausado = () => estado.pausado;
export function alternarCrono(ahora = Date.now()) {
  if (estado.pausado) { estado.pausado = false; estado.inicio = ahora; }
  else { estado.acumulado = crono(ahora); estado.inicio = null; estado.pausado = true; }
  guardar();
}
export function reiniciar() { estado.rastro = []; estado.inicio = null; estado.acumulado = 0; estado.pausado = false; guardar(); }
export const formatoCrono = (ms) => { const s = Math.floor(ms / 1000); return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((x) => String(x).padStart(2, '0')).join(':'); };
export const formatoRitmo = (s) => s == null || s > 3600 ? '--:--' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
addEventListener('pagehide', guardar);
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && guardar());

// ───────────────── Puntos fijos: BASE (la marcas tú) y COCHE (se guarda solo al pasar de coche a pie)
export function geojsonPuntos(A) {
  const f = [];
  for (const b of A.bases || []) f.push({ type: 'Feature', properties: { nombre: b.nombre.toUpperCase(), tipo: 'base' }, geometry: { type: 'Point', coordinates: b.coords } });
  if (A.coche) f.push({ type: 'Feature', properties: { nombre: 'COCHE', tipo: 'coche' }, geometry: { type: 'Point', coordinates: A.coche.coords } });
  return { type: 'FeatureCollection', features: f };
}
export function capasPuntos(map, modo) {
  const p = PALETAS[modo] || PALETAS.tactico;
  for (const id of ['rastro-pie', 'puntos-pie']) if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: map.__datos?.[id] || { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'rastro-pie', type: 'line', source: 'rastro-pie', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': p.textoFuerte, 'line-opacity': 0.7, 'line-width': 2, 'line-dasharray': [0.5, 2] } }, 'ruta-borde');
  map.addLayer({ id: 'puntos-pie', type: 'circle', source: 'puntos-pie',
    paint: { 'circle-radius': 7, 'circle-color': p.fondo, 'circle-stroke-color': p.radar, 'circle-stroke-width': 2.5, 'circle-pitch-alignment': 'viewport' } });
  map.addLayer({ id: 'puntos-pie-nombre', type: 'symbol', source: 'puntos-pie',
    layout: { 'text-field': ['get', 'nombre'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-offset': [0, -1.5],
      'text-allow-overlap': true, 'text-ignore-placement': true, 'text-letter-spacing': 0.15, 'text-pitch-alignment': 'viewport' },
    paint: { 'text-color': p.radar, 'text-halo-color': p.halo, 'text-halo-width': 2 } });
}
