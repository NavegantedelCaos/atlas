// ATLAS · capas meteorológicas (todo gratis y sin clave):
//  · Radar de lluvia: RainViewer (últimos 10 minutos, se refresca solo).
//  · Viento: Open-Meteo, flechas sobre la zona que estás viendo.
//  · Avisos AEMET: avisos amarillos, naranjas y rojos de AEMET vía Meteoalarm (EUMETNET), pintados por
//    zonas. La voz de alertas avisa («Comandante, …») si entras o tu ruta pasa por una zona con aviso.
import { registrar, mostrarInfo } from './indice.js';
import { pedirJson, vientoEn } from '../tiempo.js';
import { HttpNativo } from '../nativo.js';

const vacio = { type: 'FeatureCollection', features: [] };
const horaCorta = (t) => new Date(t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

// ───────────────── Radar de lluvia (RainViewer)
let lluvia = { host: '', path: '', time: 0, cargado: 0 }, tLluvia = null;

async function datosLluvia() {
  if (Date.now() - lluvia.cargado < 5 * 60e3 && lluvia.path) return lluvia;
  const j = await pedirJson('https://api.rainviewer.com/public/weather-maps.json');
  const ult = j.radar?.past?.at(-1);
  if (!ult) throw new Error('RainViewer no da imágenes');
  lluvia = { host: j.host, path: ult.path, time: ult.time * 1000, cargado: Date.now() };
  return lluvia;
}

function pintarLluvia(c) {
  const { map, modo } = c;
  if (map.getLayer('cl-lluvia')) map.removeLayer('cl-lluvia');
  if (map.getSource('cl-lluvia')) map.removeSource('cl-lluvia');
  if (!lluvia.path) return;
  // Esquema 2 (Universal Blue, el único gratuito desde 2026), suavizado y nieve en otro color. Zoom máximo 7.
  map.addSource('cl-lluvia', { type: 'raster', tileSize: 256, maxzoom: 7,
    tiles: [`${lluvia.host}${lluvia.path}/256/{z}/{x}/{y}/2/1_1.png`], attribution: 'Radar © RainViewer' });
  const noche = modo === 'nocturno';
  map.addLayer({ id: 'cl-lluvia', type: 'raster', source: 'cl-lluvia', paint: {
    'raster-opacity': noche ? 0.45 : 0.6, 'raster-fade-duration': 0,
    // De noche, sin azules: en gris tenue para no deslumbrar.
    'raster-saturation': noche ? -1 : 0, 'raster-brightness-max': noche ? 0.55 : 1 } }, c.debajo());
}

registrar({
  id: 'lluvia', grupo: 'METEOROLOGÍA', nombre: 'Radar de lluvia', nota: 'Precipitación de los últimos 10 minutos (RainViewer).',
  info: () => lluvia.time ? `Imagen de las ${horaCorta(lluvia.time)} · RainViewer` : 'Cargando…',
  async encender(c) {
    await datosLluvia(); pintarLluvia(c); c.repintarMenu();
    clearInterval(tLluvia);
    tLluvia = setInterval(async () => { try { const antes = lluvia.path; await datosLluvia(); if (lluvia.path !== antes) pintarLluvia(c); } catch {} }, 10 * 60e3);
  },
  reponer: (c) => pintarLluvia(c),
  apagar({ map }) {
    clearInterval(tLluvia);
    if (map.getLayer('cl-lluvia')) map.removeLayer('cl-lluvia');
    if (map.getSource('cl-lluvia')) map.removeSource('cl-lluvia');
  },
});

// ───────────────── Viento (Open-Meteo)
let viento = { datos: vacio, caja: null, t: 0 }, tViento = null, alMover = null;

function flecha() {
  // Flecha hacia arriba (norte); se gira con la dirección del viento. SDF para poder colorearla.
  const s = 48, cv = document.createElement('canvas'); cv.width = cv.height = s;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff';
  g.beginPath(); g.moveTo(24, 4); g.lineTo(36, 22); g.lineTo(28, 22); g.lineTo(28, 44); g.lineTo(20, 44); g.lineTo(20, 22); g.lineTo(12, 22); g.closePath(); g.fill();
  return g.getImageData(0, 0, s, s);
}

function pintarViento(c) {
  const { map, paleta: p } = c;
  if (!map.hasImage('cl-flecha')) map.addImage('cl-flecha', flecha(), { sdf: true });
  if (!map.getSource('cl-viento')) map.addSource('cl-viento', { type: 'geojson', data: viento.datos, attribution: 'Viento © Open-Meteo' });
  if (map.getLayer('cl-viento')) return;
  map.addLayer({ id: 'cl-viento', type: 'symbol', source: 'cl-viento', layout: {
    'icon-image': 'cl-flecha', 'icon-size': ['interpolate', ['linear'], ['get', 'vel'], 0, 0.35, 30, 0.5, 70, 0.75],
    'icon-rotate': ['get', 'hacia'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true,
    'text-field': ['concat', ['to-string', ['get', 'v']], ['case', ['>=', ['get', 'racha'], 50], ['concat', '·', ['to-string', ['get', 'racha']]], '']],
    'text-font': ['Noto Sans Bold'], 'text-size': 10, 'text-offset': [0, 1.6], 'text-allow-overlap': true },
  paint: {
    'icon-color': ['step', ['get', 'vel'], p.texto, 25, p.textoFuerte, 45, p.radar, 70, '#ff3b2f'],
    'icon-opacity': 0.85,
    'text-color': ['step', ['get', 'vel'], p.texto, 45, p.radar], 'text-halo-color': p.halo, 'text-halo-width': 1.5 } }, c.debajo());
}

async function cargarViento(c, forzar = false) {
  const b = c.map.getBounds();
  const caja = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
  // Si la vista apenas ha cambiado y los datos son recientes, no se vuelve a pedir.
  if (!forzar && viento.caja && Date.now() - viento.t < 15 * 60e3) {
    const [w, s, e, n] = viento.caja, ancho = e - w, alto = n - s;
    if (Math.abs(caja[0] - w) < ancho * 0.3 && Math.abs(caja[1] - s) < alto * 0.3 && Math.abs((caja[2] - caja[0]) - ancho) < ancho * 0.3) return;
  }
  const cols = 5, filas = 7, puntos = [];
  for (let i = 0; i < cols; i++) for (let j = 0; j < filas; j++) {
    puntos.push([caja[0] + (caja[2] - caja[0]) * (i + 0.5) / cols, caja[1] + (caja[3] - caja[1]) * (j + 0.5) / filas]);
  }
  const unicos = [...new Map(puntos.map((p) => [`${p[0].toFixed(2)},${p[1].toFixed(2)}`, p])).values()];
  const lista = await vientoEn(unicos);
  viento = { caja, t: Date.now(), datos: { type: 'FeatureCollection', features: lista.filter((x) => x.vel != null).map((x) => ({
    type: 'Feature', geometry: { type: 'Point', coordinates: x.coords },
    properties: { vel: x.vel, v: Math.round(x.vel), racha: Math.round(x.racha || 0), hacia: ((x.dir || 0) + 180) % 360 } })) } };
  c.map.getSource('cl-viento')?.setData(viento.datos);
  c.repintarMenu();
}

registrar({
  id: 'viento', grupo: 'METEOROLOGÍA', nombre: 'Viento', nota: 'Flechas hacia donde sopla, en km/h (rachas si pasan de 50). Open-Meteo.',
  info: () => viento.t ? `Actualizado a las ${horaCorta(viento.t)} · km/h · Open-Meteo` : 'Cargando…',
  async encender(c) {
    pintarViento(c);
    await cargarViento(c, true);
    clearInterval(tViento); tViento = setInterval(() => cargarViento(c, true).catch(() => {}), 15 * 60e3);
    let t = null;
    alMover = () => { clearTimeout(t); t = setTimeout(() => cargarViento(c).catch(() => {}), 1500); };
    c.map.on('moveend', alMover);
  },
  reponer: (c) => pintarViento(c),
  apagar({ map }) {
    clearInterval(tViento);
    if (alMover) map.off('moveend', alMover);
    if (map.getLayer('cl-viento')) map.removeLayer('cl-viento');
    if (map.getSource('cl-viento')) map.removeSource('cl-viento');
  },
});

// ───────────────── Avisos de AEMET (vía Meteoalarm)
const FEED = 'https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-spain';
const NIVELES = { 1: 'amarillo', 2: 'naranja', 3: 'rojo' };
const FENOMENOS = [
  [/thunder|tormenta/i, 'tormentas'], [/snow|ice|nieve|nevada|hielo/i, 'nieve'], [/rain.*flood|flood|inundac/i, 'inundaciones'],
  [/rain|lluvia|precipit/i, 'lluvias'], [/wind|viento/i, 'viento'], [/fog|niebla/i, 'nieblas'], [/coastal|coster|marine|marít/i, 'fenómenos costeros'],
  [/high.?temp|heat|calor|máxima/i, 'calor'], [/low.?temp|cold|frío|mínima/i, 'frío'], [/forest|fire|incendio/i, 'riesgo de incendios'],
  [/avalanch|alud/i, 'aludes'], [/dust|polvo/i, 'polvo en suspensión'],
];
let zonas = null, avisos = [], avisosCargados = 0, tAvisos = null, tVigilar = null;

async function cargarZonas() {
  if (zonas) return zonas;
  const r = await fetch(new URL('../../datos/zonas-avisos-es.json', import.meta.url));
  const j = await r.json();
  zonas = new Map(j.features.map((f) => [f.properties.id, f]));
  return zonas;
}

async function textoFeed() {
  if (HttpNativo) {
    const r = await HttpNativo.get({ url: FEED, responseType: 'text', connectTimeout: 20000, readTimeout: 30000 });
    if (r.status !== 200) throw new Error('Meteoalarm ' + r.status);
    return typeof r.data === 'string' ? r.data : String(r.data);
  }
  const r = await fetch(FEED);
  if (!r.ok) throw new Error('Meteoalarm ' + r.status);
  return r.text();
}

// Lee el feed Atom de Meteoalarm: un aviso por zona (código EMMA_ID) con nivel, fenómeno y horas.
export function leerFeed(xml, ahora = Date.now()) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const t = (el, n) => el.getElementsByTagNameNS('*', n)[0]?.textContent?.trim() || '';
  const lista = [];
  for (const e of doc.getElementsByTagNameNS('*', 'entry')) {
    const titulo = t(e, 'title'), evento = t(e, 'event'), sev = t(e, 'severity');
    if (/cancel/i.test(t(e, 'message_type'))) continue;
    const texto = `${titulo} ${evento}`;
    let nivel = /extreme/i.test(sev) ? 3 : /severe/i.test(sev) ? 2 : /moderate/i.test(sev) ? 1 : 0;
    if (!nivel) nivel = /\b(red|rojo)\b/i.test(texto) ? 3 : /\b(orange|naranja)\b/i.test(texto) ? 2 : /\b(yellow|amarillo)\b/i.test(texto) ? 1 : 0;
    if (!nivel) continue; // verde o sin nivel: no es un aviso
    const fin = Date.parse(t(e, 'expires')) || 0, inicio = Date.parse(t(e, 'onset') || t(e, 'effective')) || 0;
    if (fin && fin < ahora) continue;
    const geo = e.getElementsByTagNameNS('*', 'geocode')[0];
    lista.push({ id: t(e, 'identifier') || t(e, 'id') || titulo, zona: geo ? t(geo, 'value') : '', area: t(e, 'areaDesc'), nivel,
      fenomeno: FENOMENOS.find(([re]) => re.test(texto))?.[1] || 'fenómenos adversos', inicio, fin });
  }
  return lista;
}

async function cargarAvisos(forzar = false) {
  if (!forzar && Date.now() - avisosCargados < 15 * 60e3) return avisos;
  const [z, xml] = await Promise.all([cargarZonas(), textoFeed()]);
  const lista = leerFeed(xml);
  // Zona por código; si no viene, por el nombre.
  const porNombre = new Map([...z.values()].map((f) => [f.properties.nombre.toLowerCase(), f.properties.id]));
  for (const a of lista) if (!z.has(a.zona)) a.zona = porNombre.get(a.area.toLowerCase()) || a.zona;
  avisos = lista; avisosCargados = Date.now();
  return avisos;
}

// GeoJSON de las zonas con aviso (la de nivel más alto de cada zona).
function geojsonAvisos() {
  const porZona = new Map();
  for (const a of avisos) { const z = porZona.get(a.zona) || []; z.push(a); porZona.set(a.zona, z); }
  const features = [];
  for (const [id, lista] of porZona) {
    const f = zonas?.get(id); if (!f) continue;
    lista.sort((a, b) => b.nivel - a.nivel);
    features.push({ type: 'Feature', geometry: f.geometry,
      properties: { id, nombre: f.properties.nombre, nivel: lista[0].nivel, resumen: lista.map(textoAviso).join(' ') } });
  }
  return { type: 'FeatureCollection', features };
}

function pintarAvisos(c) {
  const { map, modo } = c;
  const col = modo === 'nocturno' ? ['#4a1208', '#8a2412', '#ff2a10'] : ['#ffd23f', '#ff8a1a', '#ff2a1a'];
  const color = ['match', ['get', 'nivel'], 3, col[2], 2, col[1], col[0]];
  if (!map.getSource('cl-avisos')) map.addSource('cl-avisos', { type: 'geojson', data: geojsonAvisos(), attribution: 'Avisos © AEMET vía Meteoalarm' });
  else map.getSource('cl-avisos').setData(geojsonAvisos());
  if (map.getLayer('cl-avisos-relleno')) return;
  map.addLayer({ id: 'cl-avisos-relleno', type: 'fill', source: 'cl-avisos', paint: { 'fill-color': color, 'fill-opacity': modo === 'nocturno' ? 0.22 : 0.16 } }, c.debajo());
  map.addLayer({ id: 'cl-avisos-borde', type: 'line', source: 'cl-avisos', paint: { 'line-color': color, 'line-width': 1.2, 'line-opacity': 0.8 } }, c.debajo());
}

const textoAviso = (a) => {
  const ahora = Date.now();
  const cuando = a.inicio > ahora ? `desde las ${horaCorta(a.inicio)}${a.fin ? ` hasta las ${horaCorta(a.fin)}` : ''}` : a.fin ? `hasta las ${horaCorta(a.fin)}` : '';
  const dia = a.inicio > ahora && new Date(a.inicio).getDate() !== new Date().getDate() ? ' de mañana' : '';
  return `Aviso ${NIVELES[a.nivel]} por ${a.fenomeno}${cuando ? ', ' + cuando + dia : ''}.`;
};

// ¿Está el punto dentro del polígono? (rayo)
function dentroAnillo([x, y], anillo) {
  let d = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i], [xj, yj] = anillo[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) d = !d;
  }
  return d;
}
const dentro = (p, geom) => geom.coordinates.some((poli) => dentroAnillo(p, poli[0]));

// Avisos activos (o que empiezan en las próximas horas) en un punto [lon, lat].
export async function avisosEn(p) {
  await cargarAvisos().catch(() => null);
  if (!zonas || !p) return [];
  return avisos.filter((a) => zonas.get(a.zona) && dentro(p, zonas.get(a.zona).geometry)).map((a) => ({ ...a, nombreZona: zonas.get(a.zona).properties.nombre, texto: textoAviso(a) }));
}

// ───────────────── Voz de alertas: avisa una vez por aviso si estás o tu ruta pasa por su zona.
const DICHOS = 'atlas-avisos-dichos';
function dichos() { try { return JSON.parse(localStorage.getItem(DICHOS) || '{}'); } catch { return {}; } }
function apuntar(id, fin) {
  const d = dichos(), ahora = Date.now();
  for (const k in d) if (d[k] < ahora) delete d[k];
  d[id] = fin || ahora + 24 * 3600e3;
  try { localStorage.setItem(DICHOS, JSON.stringify(d)); } catch {}
}

async function vigilar(c) {
  if (c.A.alertasMeteo === false) return;
  const pos = c.pos(); if (!pos) return;
  try { await cargarAvisos(); } catch { return; }
  if (!zonas) return;
  const minimo = c.A.alertasAmarillas === false ? 2 : 1;
  const ya = dichos(), ahora = Date.now();
  const proximo = (a) => a.nivel >= minimo && !ya[a.id] && (!a.inicio || a.inicio < ahora + 6 * 3600e3);
  // Donde estás.
  for (const a of avisos) {
    const z = zonas.get(a.zona);
    if (!z || !proximo(a) || !dentro(pos, z.geometry)) continue;
    c.alerta(`${textoAviso(a).replace(/\.$/, '')} en su zona, ${z.properties.nombre}.`);
    apuntar(a.id, a.fin);
  }
  // Por delante en la ruta (puntos cada ~2 km desde donde estás).
  const ruta = c.ruta();
  if (!ruta?.coords?.length) return;
  let i0 = 0, dmin = Infinity;
  ruta.coords.forEach((q, i) => { const d = (q[0] - pos[0]) ** 2 + (q[1] - pos[1]) ** 2; if (d < dmin) { dmin = d; i0 = i; } });
  const paso = Math.max(1, Math.round(ruta.coords.length / 400));
  const puntos = ruta.coords.slice(i0).filter((_, i) => i % paso === 0);
  const vistos = new Set();
  for (const p of puntos) {
    for (const a of avisos) {
      const z = zonas.get(a.zona);
      if (!z || vistos.has(a.id) || !proximo(a) || !dentro(p, z.geometry)) continue;
      vistos.add(a.id);
      if (dentro(pos, z.geometry)) continue; // ya se dijo arriba
      c.alerta(`en su ruta, ${textoAviso(a).replace(/^Aviso/, 'aviso').replace(/\.$/, '')}, en ${z.properties.nombre}.`);
      apuntar(a.id, a.fin);
    }
  }
}

registrar({
  id: 'avisos', grupo: 'METEOROLOGÍA', nombre: 'Avisos AEMET', nota: 'Zonas con aviso amarillo, naranja o rojo. Toca una zona para ver el aviso.',
  info: () => avisosCargados ? `${new Set(avisos.map((a) => a.zona)).size} zonas con aviso · ${horaCorta(avisosCargados)} · AEMET vía Meteoalarm` : 'Cargando…',
  async encender(c) {
    pintarAvisos(c);
    await cargarAvisos(true);
    pintarAvisos(c); c.repintarMenu();
    if (!c.map.__clicAvisos) {
      c.map.__clicAvisos = true;
      c.map.on('click', 'cl-avisos-relleno', (e) => {
        const f = e.features?.[0]; if (!f) return;
        mostrarInfo(`AVISOS · ${f.properties.nombre.toUpperCase()}`, f.properties.resumen);
      });
    }
  },
  reponer: (c) => pintarAvisos(c),
  apagar({ map }) {
    for (const id of ['cl-avisos-borde', 'cl-avisos-relleno']) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource('cl-avisos')) map.removeSource('cl-avisos');
  },
  // Aunque la capa esté apagada, la voz de alertas sigue vigilando los avisos.
  siempre(c) {
    clearInterval(tAvisos); clearInterval(tVigilar);
    const refrescar = async () => {
      try { await cargarAvisos(true); if (c.map.getSource('cl-avisos')) c.map.getSource('cl-avisos').setData(geojsonAvisos()); } catch {}
      vigilar(c);
    };
    setTimeout(refrescar, 20e3);
    tAvisos = setInterval(refrescar, 15 * 60e3);
    tVigilar = setInterval(() => vigilar(c), 2 * 60e3);
  },
});
