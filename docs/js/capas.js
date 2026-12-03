// ATLAS · capas de información configuradas desde ONIX (Cortex/ATLAS/capas.json).
// El móvil las pide al servidor del PC, las guarda para usarlas sin cobertura y las pinta en el mapa.
import { kvLeer, kvGuardar } from './almacen.js';
import { PALETAS } from './mapa.js';

// Capas del estilo que se pueden ocultar desde ONIX.
const BASE = {
  radares: ['radares', 'radares-limite'],
  rastro: ['rastro'],
  nombresVias: ['nombres-vias'],
  referencias: ['refs-vias'],
  lugares: ['lugares'],
  limites: ['limites'],
};
let config = null; // { base, propias: [{ id, nombre, color, rotulos, visible, datos }], actualizado, recibido }
export const actual = () => config;

export async function cargarGuardadas() {
  try { config = (await kvLeer('capas')) || null; } catch { config = null; }
  return config;
}

// Pide las capas al PC. Devuelve true si han cambiado.
export async function actualizar(pc) {
  if (!pc) return false;
  const r = await fetch(pc.replace(/\/$/, '') + '/api/capas', { cache: 'no-store' });
  if (!r.ok) throw new Error('El PC respondió ' + r.status);
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || 'Respuesta extraña del PC');
  const nueva = { base: j.base || {}, propias: j.propias || [], actualizado: j.actualizado, recibido: Date.now() };
  // Si una capa no ha podido leerse ahora (o está oculta), se conservan sus datos anteriores.
  for (const c of nueva.propias) if (!c.datos) c.datos = config?.propias?.find((x) => x.id === c.id)?.datos || null;
  const cambio = !config || config.actualizado !== nueva.actualizado || JSON.stringify(config.propias.map((c) => c.datos)) !== JSON.stringify(nueva.propias.map((c) => c.datos));
  config = nueva;
  try { await kvGuardar('capas', config); } catch {}
  return cambio;
}

const es = (...t) => ['match', ['geometry-type'], t, true, false];
const TIPO = { area: es('Polygon', 'MultiPolygon'), linea: es('LineString', 'MultiLineString', 'Polygon', 'MultiPolygon'), punto: es('Point', 'MultiPoint') };
const ids = (c) => [`cx-${c.id}-relleno`, `cx-${c.id}-linea`, `cx-${c.id}-punto`, `cx-${c.id}-nombre`];

// Pone (o vuelve a poner tras cambiar de estilo) las capas en el mapa.
export function aplicar(map, modo) {
  if (!config || !map.getLayer('ruta-borde')) return;
  const p = PALETAS[modo] || PALETAS.tactico;
  for (const [k, capas] of Object.entries(BASE)) {
    const v = config.base?.[k] === false ? 'none' : 'visible';
    for (const id of capas) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
  }
  // Fuera lo que ya no esté en la configuración.
  for (const l of map.getStyle().layers) if (l.id.startsWith('cx-') && !config.propias.some((c) => ids(c).includes(l.id))) map.removeLayer(l.id);
  for (const s of Object.keys(map.getStyle().sources)) if (s.startsWith('cx-') && !config.propias.some((c) => 'cx-' + c.id === s)) map.removeSource(s);

  for (const c of config.propias) {
    const fuente = 'cx-' + c.id;
    const datos = c.datos || { type: 'FeatureCollection', features: [] };
    if (map.getSource(fuente)) map.getSource(fuente).setData(datos); else map.addSource(fuente, { type: 'geojson', data: datos });
    // De noche, todas en la paleta roja para no deslumbrar.
    const color = modo === 'nocturno' ? p.textoFuerte : c.color;
    const vis = c.visible === false ? 'none' : 'visible';
    const [relleno, linea, punto, nombre] = ids(c);
    const poner = (def) => { if (map.getLayer(def.id)) map.removeLayer(def.id); map.addLayer(def, 'ruta-borde'); };
    poner({ id: relleno, type: 'fill', source: fuente, filter: TIPO.area, layout: { visibility: vis },
      paint: { 'fill-color': color, 'fill-opacity': 0.12 } });
    poner({ id: linea, type: 'line', source: fuente, filter: TIPO.linea,
      layout: { visibility: vis, 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': color, 'line-width': 2, 'line-opacity': 0.75 } });
    poner({ id: punto, type: 'circle', source: fuente, filter: TIPO.punto, layout: { visibility: vis },
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 3, 14, 6.5], 'circle-color': p.fondo,
        'circle-stroke-color': color, 'circle-stroke-width': 2, 'circle-pitch-alignment': 'viewport' } });
    poner({ id: nombre, type: 'symbol', source: fuente, minzoom: 11, filter: TIPO.punto,
      layout: { visibility: c.rotulos === false ? 'none' : vis, 'text-field': ['coalesce', ['get', 'nombre'], ['get', 'name'], ''],
        'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-offset': [0, -1.4], 'text-letter-spacing': 0.1,
        'text-transform': 'uppercase', 'text-pitch-alignment': 'viewport' },
      paint: { 'text-color': color, 'text-halo-color': p.halo, 'text-halo-width': 2 } });
  }
}

// Ids de las capas de puntos (para tocar un punto y abrirlo).
export const capasTocables = () => (config?.propias || []).map((c) => `cx-${c.id}-punto`);

// Recuadro que abarca todas las capas propias visibles (para la vista previa de ONIX).
export function limites() {
  let b = null;
  const mas = ([x, y]) => { b = b ? [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)] : [x, y, x, y]; };
  const recorrer = (c) => (typeof c[0] === 'number' ? mas(c) : c.forEach(recorrer));
  for (const c of config?.propias || []) if (c.visible !== false) for (const f of c.datos?.features || []) if (f.geometry?.coordinates) recorrer(f.geometry.coordinates);
  return b;
}

export function resumen() {
  if (!config) return 'Sin capas de Cortex todavía. Se configuran en ONIX y llegan al conectar con el PC.';
  const vis = config.propias.filter((c) => c.visible !== false);
  const n = vis.reduce((s, c) => s + (c.datos?.features?.length || 0), 0);
  const ocultas = Object.entries(config.base || {}).filter(([, v]) => v === false).length;
  return `${vis.length} capa(s) de Cortex · ${n.toLocaleString('es-ES')} elementos${ocultas ? ` · ${ocultas} capa(s) del mapa ocultas` : ''} · recibidas ${new Date(config.recibido).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })}`;
}
