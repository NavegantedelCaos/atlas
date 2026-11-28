// Radares fijos de España (OpenStreetMap: highway=speed_camera).
// Copia incluida en la app + actualización semanal desde Overpass, guardada en el móvil.
import { distancia, rumbo, difAngulo } from './geo.js';
import { kvLeer, kvGuardar } from './almacen.js';
import { CONSULTA, compactar } from './radares-nucleo.mjs';

const SERVIDORES = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const SEMANA = 7 * 864e5;

export let lista = []; // [{lat, lon, max, dir, nota}]
export let fecha = null;
let rejilla = new Map();

const clave = (lat, lon) => `${Math.floor(lat * 20)}:${Math.floor(lon * 20)}`; // celdas de ~5 km

function indexar(datos) {
  lista = datos.r.map(([lat, lon, max, dir, nota]) => ({ lat, lon, max, dir, nota }));
  fecha = datos.fecha;
  rejilla = new Map();
  for (const r of lista) {
    const k = clave(r.lat, r.lon);
    if (!rejilla.has(k)) rejilla.set(k, []);
    rejilla.get(k).push(r);
  }
}

export async function cargar() {
  const guardado = await kvLeer('radares').catch(() => null);
  if (guardado) indexar(guardado);
  else {
    const r = await fetch('datos/radares-es.json');
    indexar(await r.json());
  }
  return { total: lista.length, fecha };
}

export async function actualizarSiToca(forzar = false) {
  if (!forzar && fecha && Date.now() - new Date(fecha).getTime() < SEMANA) return null;
  for (const url of SERVIDORES) {
    try {
      const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: CONSULTA }) });
      if (!r.ok) continue;
      const j = await r.json();
      const datos = { fecha: new Date().toISOString(), fuente: 'OpenStreetMap', r: compactar(j.elements || []) };
      if (datos.r.length < 1000) continue; // respuesta incompleta: no sustituye a la buena
      indexar(datos);
      await kvGuardar('radares', datos);
      return { total: lista.length, fecha };
    } catch { /* prueba el siguiente */ }
  }
  throw new Error('No se pudieron actualizar los radares (servidores ocupados)');
}

export function cercanos(lat, lon) {
  const out = [];
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
    const k = `${Math.floor(lat * 20) + a}:${Math.floor(lon * 20) + b}`;
    if (rejilla.has(k)) out.push(...rejilla.get(k));
  }
  return out;
}

export function geojson() {
  return { type: 'FeatureCollection', features: lista.map((r) => ({
    type: 'Feature', geometry: { type: 'Point', coordinates: [r.lon, r.lat] }, properties: { max: r.max } })) };
}

// Vigilancia: devuelve el radar que hay delante, dentro de la distancia de aviso.
const avisados = new Map(); // radar → hora del aviso
export function vigilar(pos, rumboActual, velocidad) {
  if (rumboActual == null || velocidad < 4) return null; // parado o sin rumbo fiable
  const alcance = Math.min(1200, Math.max(350, velocidad * 22));
  let mejor = null;
  for (const r of cercanos(pos[1], pos[0])) {
    const d = distancia(pos, [r.lon, r.lat]);
    if (d > alcance) continue;
    const delante = difAngulo(rumbo(pos, [r.lon, r.lat]), rumboActual) < 32 || d < 40;
    const sentido = r.dir < 0 || difAngulo(r.dir, rumboActual) < 70;
    if (!delante || !sentido) continue;
    if (!mejor || d < mejor.d) mejor = { radar: r, d };
  }
  if (!mejor) return null;
  const antes = avisados.get(mejor.radar);
  const nuevo = !antes || Date.now() - antes > 180000;
  if (nuevo) avisados.set(mejor.radar, Date.now());
  return { ...mejor, nuevo };
}
