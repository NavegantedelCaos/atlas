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
    const fin = p.maneuver.type === 'arrive';
    lista.push({ indice: i, n: lista.length + 1, coords: p.maneuver.location, fin, inicio: p.inicio });
  });
  lista.forEach((w) => (w.nombre = w.fin ? 'OBJ' : `WP${w.n}`));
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
