// ATLAS · capas de información. La configuración vive en Cortex (ATLAS/capas.json) y se edita desde ONIX.
// El servidor la lee, saca de Cortex los datos de cada capa propia y se la da al móvil ya en GeoJSON.
// Tipos de capa propia:
//   notas       → notas de Cortex con coordenadas en sus propiedades (coordenadas, location, lat/lon…),
//                 filtradas por carpeta, etiqueta y/o tipo.
//   archivo     → un .geojson, .gpx o .kml de la bóveda.
//   recorridos  → las trazas de ATLAS guardadas en Recorridos de los últimos N días (de un usuario o de todos).
import { readFile, writeFile, readdir, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';

export const BASE = {
  radares: { nombre: 'Radares fijos', pred: true },
  rastro: { nombre: 'Rastro del recorrido', pred: true },
  nombresVias: { nombre: 'Nombres de calles', pred: true },
  referencias: { nombre: 'Números de carretera', pred: true },
  lugares: { nombre: 'Ciudades y pueblos', pred: true },
  limites: { nombre: 'Límites administrativos', pred: true },
};
export const TIPOS = ['notas', 'archivo', 'recorridos'];
const COLOR = /^#[0-9a-f]{6}$/i;
const MAX_ELEMENTOS = 5000;

export function configPredeterminada() {
  return { version: 1, actualizado: null, base: Object.fromEntries(Object.entries(BASE).map(([k, v]) => [k, v.pred])), propias: [] };
}

// Deja la configuración en una forma conocida (lo que venga de fuera se limpia aquí).
export function normalizar(c) {
  const pred = configPredeterminada();
  const base = { ...pred.base };
  for (const k of Object.keys(BASE)) if (typeof c?.base?.[k] === 'boolean') base[k] = c.base[k];
  const ids = new Set();
  const propias = [];
  for (const x of Array.isArray(c?.propias) ? c.propias.slice(0, 40) : []) {
    if (!x || !TIPOS.includes(x.tipo)) continue;
    let id = String(x.id || '').replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'capa';
    while (ids.has(id)) id += '-2';
    ids.add(id);
    const t = (s, n = 120) => String(s ?? '').trim().slice(0, n);
    propias.push({
      id, tipo: x.tipo, nombre: t(x.nombre, 60) || 'Capa', visible: x.visible !== false,
      color: COLOR.test(x.color) ? x.color.toLowerCase() : '#00d1ff', rotulos: x.rotulos !== false,
      carpeta: t(x.carpeta).replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''), etiqueta: t(x.etiqueta, 60).replace(/^#/, ''),
      tipoNota: t(x.tipoNota, 60), ruta: t(x.ruta, 240).replace(/\\/g, '/').replace(/^\/+/, ''),
      dias: Math.max(1, Math.min(3650, Math.round(+x.dias || 30))),
      usuario: String(x.usuario ?? '').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 20),
    });
  }
  return { version: 1, actualizado: c?.actualizado || null, base, propias };
}

export function crearCapas(cortex) {
  const archivoConfig = path.join(cortex, 'ATLAS', 'capas.json');
  const dentro = (rel) => {
    const p = path.resolve(cortex, rel);
    if (p !== cortex && !p.startsWith(cortex + path.sep)) throw new Error('Ruta fuera de Cortex: ' + rel);
    return p;
  };

  async function leerConfig() {
    try { return normalizar(JSON.parse(await readFile(archivoConfig, 'utf8'))); } catch { return configPredeterminada(); }
  }
  async function guardarConfig(c) {
    const limpia = normalizar(c);
    limpia.actualizado = new Date().toISOString();
    await mkdir(path.dirname(archivoConfig), { recursive: true });
    const tmp = archivoConfig + '.tmp';
    await writeFile(tmp, JSON.stringify(limpia, null, 2) + '\n', 'utf8');
    await rename(tmp, archivoConfig);
    cache = null;
    return limpia;
  }

  // ── Notas con coordenadas (se recorren una vez y se guardan 30 s)
  let cache = null;
  async function notas() {
    if (cache && Date.now() - cache.t < 30000) return cache.lista;
    const lista = [];
    async function recorrer(dir, rel) {
      let entradas; try { entradas = await readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entradas) {
        if (e.name.startsWith('.') || e.name === 'node_modules') continue;
        const r = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) await recorrer(path.join(dir, e.name), r);
        else if (e.name.endsWith('.md')) {
          let texto; try { texto = await readFile(path.join(dir, e.name), 'utf8'); } catch { continue; }
          const fm = frontmatter(texto);
          const coords = coordenadas(fm);
          if (!coords) continue;
          lista.push({ rel: r, nombre: fm.title || fm['título'] || e.name.replace(/\.md$/, ''), fm, coords, etiquetas: etiquetas(fm, texto) });
        }
      }
    }
    await recorrer(cortex, '');
    cache = { t: Date.now(), lista };
    return lista;
  }

  async function datosCapa(c) {
    const fc = { type: 'FeatureCollection', features: [] };
    if (c.tipo === 'notas') {
      for (const n of await notas()) {
        if (c.carpeta && !(n.rel === c.carpeta || n.rel.startsWith(c.carpeta + '/'))) continue;
        if (c.etiqueta && !n.etiquetas.some((t) => t.toLowerCase() === c.etiqueta.toLowerCase() || t.toLowerCase().startsWith(c.etiqueta.toLowerCase() + '/'))) continue;
        if (c.tipoNota && String(n.fm.tipo || '').toLowerCase() !== c.tipoNota.toLowerCase()) continue;
        fc.features.push({ type: 'Feature', properties: { nombre: n.nombre, nota: n.rel }, geometry: { type: 'Point', coordinates: [n.coords[1], n.coords[0]] } });
      }
    } else if (c.tipo === 'archivo') {
      if (!c.ruta) throw new Error('Falta el archivo');
      const texto = await readFile(dentro(c.ruta), 'utf8');
      const ext = path.extname(c.ruta).toLowerCase();
      const g = ext === '.gpx' ? deGpx(texto) : ext === '.kml' ? deKml(texto) : deGeojson(texto);
      fc.features = g.features;
    } else if (c.tipo === 'recorridos') {
      // Recorridos/<USUARIO>/<AAAA>/<AAAA-MM>/<AAAA-MM-DD HHMM — …>.gpx (y sueltos en Recorridos/, de versiones antiguas)
      const desde = new Date(Date.now() - c.dias * 864e5).toISOString().slice(0, 10);
      const fs = [];
      async function buscarGpx(rel, nivel) {
        let es = []; try { es = await readdir(path.join(cortex, rel), { withFileTypes: true }); } catch { return; }
        for (const e of es) {
          if (e.isDirectory() && nivel < 3) {
            if (nivel === 0 && c.usuario && e.name !== c.usuario) continue;
            if (nivel === 1 && e.name < desde.slice(0, 4)) continue;
            if (nivel === 2 && e.name < desde.slice(0, 7)) continue;
            await buscarGpx(rel + '/' + e.name, nivel + 1);
          } else if (e.isFile() && e.name.endsWith('.gpx') && e.name.slice(0, 10) >= desde && (nivel === 3 || !c.usuario)) fs.push({ rel, f: e.name, usuario: nivel === 3 ? rel.split('/')[1] : '' });
        }
      }
      await buscarGpx('Recorridos', 0);
      fs.sort((a, b) => b.f.localeCompare(a.f)).splice(200);
      for (const { rel, f, usuario } of fs) {
        const g = deGpx(await readFile(path.join(cortex, rel, f), 'utf8'), 400);
        for (const x of g.features) if (x.geometry.type === 'LineString') fc.features.push({ ...x, properties: { nombre: (usuario ? usuario + ' · ' : '') + f.replace(/\.gpx$/, ''), usuario, nota: rel + '/' + f.replace(/\.gpx$/, '.md') } });
      }
    }
    if (fc.features.length > MAX_ELEMENTOS) fc.features.length = MAX_ELEMENTOS;
    return fc;
  }

  // Lo que pide el móvil: la configuración con los datos de cada capa propia visible.
  async function paraMovil() {
    const c = await leerConfig();
    const propias = [];
    for (const x of c.propias) {
      if (!x.visible) { propias.push({ ...x, datos: null }); continue; }
      try { propias.push({ ...x, datos: await datosCapa(x) }); } catch (e) { propias.push({ ...x, datos: null, error: e.message }); }
    }
    return { ...c, propias };
  }

  // Para ONIX: cuántos elementos tiene cada capa (y el error, si lo hay).
  async function resumen() {
    const c = await leerConfig();
    const capas = [];
    for (const x of c.propias) {
      try { const d = await datosCapa(x); capas.push({ id: x.id, elementos: d.features.length }); } catch (e) { capas.push({ id: x.id, elementos: 0, error: e.message }); }
    }
    return { capas, notasConCoordenadas: (await notas()).length };
  }

  return { archivoConfig, leerConfig, guardarConfig, paraMovil, resumen, datosCapa };
}

// ───────────────── Lectura de formatos
// Propiedades YAML del principio de la nota (lo justo: clave: valor, listas con guiones y [a, b]).
export function frontmatter(texto) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(texto);
  const o = {};
  if (!m) return o;
  let clave = null;
  for (const linea of m[1].split(/\r?\n/)) {
    const item = /^\s+-\s*(.*)$/.exec(linea);
    if (item && clave) { if (!Array.isArray(o[clave])) o[clave] = []; o[clave].push(valor(item[1])); continue; }
    const kv = /^([^\s:#][^:]*):\s*(.*)$/.exec(linea);
    if (!kv) continue;
    clave = kv[1].trim();
    o[clave] = kv[2] === '' ? '' : valor(kv[2]);
  }
  return o;
}
function valor(s) {
  s = s.trim();
  if (/^\[.*\]$/.test(s)) return s.slice(1, -1).split(',').map((x) => valor(x));
  if (/^(["']).*\1$/.test(s)) return s.slice(1, -1);
  if (/^-?\d+(\.\d+)?$/.test(s)) return +s;
  return s;
}
const num = (x) => (typeof x === 'number' ? x : typeof x === 'string' && /^-?\d+(\.\d+)?$/.test(x.trim()) ? +x : NaN);
const valida = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);

// [lat, lon] a partir de las propiedades: «coordenadas: 40.41, -3.70», «location: [40.41, -3.70]», lat/lon…
export function coordenadas(fm) {
  for (const k of ['coordenadas', 'coords', 'location', 'ubicación', 'ubicacion', 'posición', 'posicion', 'gps']) {
    const v = fm[k];
    if (v == null || v === '') continue;
    const par = Array.isArray(v) ? v.map(num) : String(v).split(/[,;\s]+/).filter(Boolean).map(num);
    if (par.length >= 2 && valida(par[0], par[1])) return [par[0], par[1]];
  }
  const lat = num(fm.lat ?? fm.latitud ?? fm.latitude), lon = num(fm.lon ?? fm.lng ?? fm.longitud ?? fm.longitude);
  return valida(lat, lon) ? [lat, lon] : null;
}

function etiquetas(fm, texto) {
  const t = [];
  for (const k of ['tags', 'etiquetas', 'tag']) {
    const v = fm[k];
    if (Array.isArray(v)) t.push(...v.map(String)); else if (typeof v === 'string' && v) t.push(...v.split(/[,\s]+/));
  }
  const cuerpo = texto.replace(/^---[\s\S]*?\n---/, '').replace(/```[\s\S]*?```/g, '');
  for (const m of cuerpo.matchAll(/(?:^|\s)#([\p{L}\p{N}_\-/]+)/gu)) t.push(m[1]);
  return [...new Set(t.map((x) => x.replace(/^#/, '')).filter(Boolean))];
}

function deGeojson(texto) {
  const g = JSON.parse(texto);
  if (g.type === 'FeatureCollection') return { features: (g.features || []).filter((f) => f?.geometry) };
  if (g.type === 'Feature') return { features: [g] };
  if (g.type && g.coordinates) return { features: [{ type: 'Feature', properties: {}, geometry: g }] };
  throw new Error('El archivo no es GeoJSON');
}

const attr = (s, a) => +(new RegExp(`${a}="([^"]+)"`).exec(s)?.[1]);
const nombreXml = (s) => (/<name>([\s\S]*?)<\/name>/.exec(s)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '').trim();
function aligerar(coords, max) {
  if (coords.length <= max) return coords;
  const paso = coords.length / max;
  const r = [];
  for (let i = 0; i < max; i++) r.push(coords[Math.floor(i * paso)]);
  r.push(coords[coords.length - 1]);
  return r;
}
export function deGpx(texto, max = 2000) {
  const features = [];
  for (const m of texto.matchAll(/<wpt\b([^>]*)>([\s\S]*?)<\/wpt>/g)) {
    const lat = attr(m[1], 'lat'), lon = attr(m[1], 'lon');
    if (valida(lat, lon)) features.push({ type: 'Feature', properties: { nombre: nombreXml(m[2]) }, geometry: { type: 'Point', coordinates: [lon, lat] } });
  }
  for (const m of texto.matchAll(/<(trk|rte)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
    const pts = [...m[2].matchAll(/<(?:trkpt|rtept)\b([^>]*)>/g)].map((p) => [attr(p[1], 'lon'), attr(p[1], 'lat')]).filter(([x, y]) => valida(y, x));
    if (pts.length > 1) features.push({ type: 'Feature', properties: { nombre: nombreXml(m[2].replace(/<(trkseg|trkpt|rtept)[\s\S]*/, '')) }, geometry: { type: 'LineString', coordinates: aligerar(pts, max) } });
  }
  return { features };
}
export function deKml(texto) {
  const features = [];
  const pares = (s) => s.trim().split(/\s+/).map((c) => c.split(',').map(Number)).filter(([x, y]) => valida(y, x)).map(([x, y]) => [x, y]);
  for (const m of texto.matchAll(/<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/g)) {
    const nombre = nombreXml(m[1]);
    const punto = /<Point>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/.exec(m[1]);
    const linea = /<LineString>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/.exec(m[1]);
    const poli = /<Polygon>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/.exec(m[1]);
    if (punto) { const c = pares(punto[1])[0]; if (c) features.push({ type: 'Feature', properties: { nombre }, geometry: { type: 'Point', coordinates: c } }); }
    else if (linea) { const c = pares(linea[1]); if (c.length > 1) features.push({ type: 'Feature', properties: { nombre }, geometry: { type: 'LineString', coordinates: aligerar(c, 2000) } }); }
    else if (poli) { const c = pares(poli[1]); if (c.length > 3) features.push({ type: 'Feature', properties: { nombre }, geometry: { type: 'Polygon', coordinates: [c] } }); }
  }
  return { features };
}
