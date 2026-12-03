// ATLAS · capas de situación (gratis):
//  · Incendios activos: focos de calor detectados por satélite (NASA FIRMS, VIIRS, últimas 24 h).
//  · Terremotos: USGS, magnitud 2,5 o más en la última semana.
// Con ruta activa, la voz de alertas avisa de un incendio a menos de 3 km de la ruta.
import { registrar, mostrarInfo, porDelante, yaDicha, apuntarDicha, kmHablados } from './indice.js';
import { pedirJson, pedirTexto } from '../tiempo.js';

const vacio = { type: 'FeatureCollection', features: [] };
const horaCorta = (t) => new Date(t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
const fechaHora = (t) => new Date(t).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
// Península, Baleares, Canarias, Ceuta, Melilla y alrededores.
const ZONA = { w: -19, s: 26.5, e: 6, n: 45 };

// ───────────────── Incendios (NASA FIRMS)
// Ficheros públicos de FIRMS (Europa, 24 h). Si los dos fallan y hay clave de FIRMS en Ajustes, se usa la API.
const FIRMS = [
  'https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Europe_24h.csv',
  'https://firms.modaps.eosdis.nasa.gov/data/active_fire/suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_Europe_24h.csv',
];
let fuegos = { datos: vacio, t: 0, fuente: '' }, tFuegos = null, clicFuegos = false;

export function leerCsvFirms(csv) {
  const lineas = csv.trim().split(/\r?\n/);
  const cab = lineas.shift()?.split(',') || [];
  const k = (n) => cab.indexOf(n);
  const [la, lo, fe, ho, co, frp, dn] = ['latitude', 'longitude', 'acq_date', 'acq_time', 'confidence', 'frp', 'daynight'].map(k);
  if (la < 0 || lo < 0) throw new Error('CSV de FIRMS inesperado');
  const features = [];
  for (const l of lineas) {
    const c = l.split(',');
    const lat = +c[la], lon = +c[lo];
    if (!(lon >= ZONA.w && lon <= ZONA.e && lat >= ZONA.s && lat <= ZONA.n)) continue;
    const hhmm = (c[ho] || '0000').padStart(4, '0');
    const t = Date.parse(`${c[fe]}T${hhmm.slice(0, 2)}:${hhmm.slice(2)}:00Z`) || 0;
    const conf = c[co] || '';
    const nivel = /^h/i.test(conf) || +conf >= 80 ? 2 : /^l/i.test(conf) || (+conf && +conf < 30) ? 0 : 1;
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] },
      properties: { t, frp: +c[frp] || 0, nivel, noche: c[dn] === 'N' } });
  }
  return { type: 'FeatureCollection', features };
}

async function cargarFuegos(A, forzar = false) {
  if (!forzar && Date.now() - fuegos.t < 30 * 60e3) return fuegos;
  let ultimo;
  for (const url of FIRMS) {
    try { fuegos = { datos: leerCsvFirms(await pedirTexto(url)), t: Date.now(), fuente: 'NASA FIRMS (VIIRS)' }; return fuegos; }
    catch (e) { ultimo = e; }
  }
  if (A.claveFirms) {
    const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(A.claveFirms)}/VIIRS_NOAA20_NRT/${ZONA.w},${ZONA.s},${ZONA.e},${ZONA.n}/1`;
    fuegos = { datos: leerCsvFirms(await pedirTexto(url)), t: Date.now(), fuente: 'NASA FIRMS (API)' };
    return fuegos;
  }
  throw new Error('NASA FIRMS no responde' + (ultimo ? ` (${ultimo.message})` : ''));
}

function pintarFuegos(c) {
  const { map, modo } = c;
  if (!map.getSource('cl-fuegos')) map.addSource('cl-fuegos', { type: 'geojson', data: fuegos.datos, attribution: 'Incendios © NASA FIRMS' });
  if (map.getLayer('cl-fuegos')) return;
  const noche = modo === 'nocturno';
  map.addLayer({ id: 'cl-fuegos', type: 'circle', source: 'cl-fuegos', paint: {
    'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, ['interpolate', ['linear'], ['get', 'frp'], 0, 2, 50, 4, 300, 7], 12, ['interpolate', ['linear'], ['get', 'frp'], 0, 5, 50, 9, 300, 14]],
    'circle-color': noche ? ['match', ['get', 'nivel'], 2, '#ff2a10', 1, '#b0300f', '#5e1a0e'] : ['match', ['get', 'nivel'], 2, '#ff3b1f', 1, '#ff8a1a', '#ffc24a'],
    'circle-opacity': 0.85, 'circle-stroke-color': '#000', 'circle-stroke-width': 1 } });
  if (!clicFuegos) {
    clicFuegos = true;
    map.on('click', 'cl-fuegos', (e) => {
      const p = e.features?.[0]?.properties; if (!p) return;
      mostrarInfo('FOCO DE CALOR · SATÉLITE', `Detectado el ${fechaHora(p.t)}${p.noche ? ' (de noche)' : ''}. Confianza ${['baja', 'media', 'alta'][p.nivel]}, potencia ${Math.round(p.frp)} MW. Puede ser un incendio forestal, una quema agrícola o una industria.`);
    });
  }
}

registrar({
  id: 'fuegos', grupo: 'SITUACIÓN', nombre: 'Incendios activos', nota: 'Focos de calor vistos por satélite en las últimas 24 h (NASA FIRMS).',
  info: () => fuegos.t ? `${fuegos.datos.features.length} focos · ${horaCorta(fuegos.t)} · ${fuegos.fuente}` : 'Cargando…',
  async encender(c) {
    pintarFuegos(c);
    await cargarFuegos(c.A, true);
    c.map.getSource('cl-fuegos')?.setData(fuegos.datos); c.repintarMenu();
    clearInterval(tFuegos);
    tFuegos = setInterval(async () => { try { await cargarFuegos(c.A, true); c.map.getSource('cl-fuegos')?.setData(fuegos.datos); } catch {} }, 30 * 60e3);
  },
  reponer: (c) => pintarFuegos(c),
  apagar({ map }) {
    clearInterval(tFuegos);
    if (map.getLayer('cl-fuegos')) map.removeLayer('cl-fuegos');
    if (map.getSource('cl-fuegos')) map.removeSource('cl-fuegos');
  },
  // Con ruta activa: aviso de incendio cerca de la ruta (aunque la capa esté apagada).
  siempre(c) {
    const vigilar = async () => {
      if (c.A.alertasMeteo === false || !c.ruta() || !c.pos()) return;
      try { await cargarFuegos(c.A); } catch { return; }
      const cerca = porDelante(c.ruta(), c.pos(), fuegos.datos.features.filter((f) => f.properties.nivel >= 1 && Date.now() - f.properties.t < 12 * 3600e3),
        (f) => f.geometry.coordinates, 3000, 200);
      for (const { item, dist } of cerca.slice(0, 2)) {
        const id = 'fuego:' + item.geometry.coordinates.map((x) => x.toFixed(2)).join(',');
        if (yaDicha(id)) continue;
        c.alerta(`foco de incendio detectado por satélite junto a su ruta, a ${kmHablados(dist)}.`);
        apuntarDicha(id);
      }
    };
    setInterval(vigilar, 5 * 60e3);
    setTimeout(vigilar, 60e3);
  },
});

// ───────────────── Terremotos (USGS)
let sismos = { datos: vacio, t: 0 }, tSismos = null, clicSismos = false;

async function cargarSismos() {
  const j = await pedirJson('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson');
  const ahora = Date.now();
  sismos = { t: ahora, datos: { type: 'FeatureCollection', features: (j.features || []).map((f) => ({
    type: 'Feature', geometry: { type: 'Point', coordinates: f.geometry.coordinates.slice(0, 2) },
    properties: { mag: +f.properties.mag || 0, lugar: f.properties.place || '', t: f.properties.time, prof: f.geometry.coordinates[2], horas: (ahora - f.properties.time) / 3600e3 } })) } };
  return sismos;
}

function pintarSismos(c) {
  const { map, paleta: p, modo } = c;
  if (!map.getSource('cl-sismos')) map.addSource('cl-sismos', { type: 'geojson', data: sismos.datos, attribution: 'Terremotos © USGS' });
  if (map.getLayer('cl-sismos')) return;
  map.addLayer({ id: 'cl-sismos', type: 'circle', source: 'cl-sismos', paint: {
    'circle-radius': ['interpolate', ['linear'], ['get', 'mag'], 2.5, 3, 4, 6, 6, 12, 8, 22],
    'circle-color': 'rgba(0,0,0,0)',
    'circle-stroke-color': modo === 'nocturno' ? p.textoFuerte : ['step', ['get', 'mag'], '#c9b458', 4, '#ff8a1a', 5.5, '#ff2a1a'],
    'circle-stroke-width': ['case', ['<', ['get', 'horas'], 24], 2.2, 1.2],
    'circle-stroke-opacity': ['case', ['<', ['get', 'horas'], 24], 1, 0.55] } });
  if (!clicSismos) {
    clicSismos = true;
    map.on('click', 'cl-sismos', (e) => {
      const q = e.features?.[0]?.properties; if (!q) return;
      mostrarInfo(`TERREMOTO · M ${(+q.mag).toFixed(1).replace('.', ',')}`, `${q.lugar}. ${fechaHora(q.t)}, a ${Math.round(q.prof)} km de profundidad.`);
    });
  }
}

registrar({
  id: 'sismos', grupo: 'SITUACIÓN', nombre: 'Terremotos', nota: 'Magnitud 2,5 o más en los últimos 7 días (USGS). Más marcados los de las últimas 24 h.',
  info: () => sismos.t ? `${sismos.datos.features.length} en el mundo · ${horaCorta(sismos.t)} · USGS` : 'Cargando…',
  async encender(c) {
    pintarSismos(c);
    await cargarSismos();
    c.map.getSource('cl-sismos')?.setData(sismos.datos); c.repintarMenu();
    clearInterval(tSismos);
    tSismos = setInterval(async () => { try { await cargarSismos(); c.map.getSource('cl-sismos')?.setData(sismos.datos); } catch {} }, 15 * 60e3);
  },
  reponer: (c) => pintarSismos(c),
  apagar({ map }) {
    clearInterval(tSismos);
    if (map.getLayer('cl-sismos')) map.removeLayer('cl-sismos');
    if (map.getSource('cl-sismos')) map.removeSource('cl-sismos');
  },
});
