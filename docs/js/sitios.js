// Búsqueda de sitios para el asistente: gasolineras con precio (Ministerio, España) y el resto con
// OpenStreetMap (Overpass). Busca a lo largo de la ruta que llevas (por delante de ti) o cerca de ti,
// y ordena por cercanía y, si hay precio, por lo que te cuesta de verdad (precio + kilómetros de más).
import { distancia, proyectar } from './geo.js';
import { kvLeer, kvGuardar } from './almacen.js';
import { HttpNativo } from './nativo.js';

const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const MINISTERIO = 'https://sedeaplicaciones.minetur.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres/';

// Qué se busca. «re» reconoce la palabra en lo que dices (sin tildes); «q» es el filtro de Overpass.
export const CATEGORIAS = {
  area: { uno: 'área de servicio', varios: 'áreas de servicio', re: /\barea(s)? de (servicio|descanso)\b|\bdescansar\b/, q: ['["highway"~"^(services|rest_area)$"]'] },
  gasolinera: { uno: 'gasolinera', varios: 'gasolineras', re: /gasolin|surtidor|repost|combustible|gasoil|gasoleo|diesel|echar (gasolina|gasoil)/, q: ['["amenity"="fuel"]'] },
  cargador: { uno: 'cargador', varios: 'cargadores', re: /cargador|recarga|enchufe|electrolinera/, q: ['["amenity"="charging_station"]'] },
  hotel: { uno: 'alojamiento', varios: 'alojamientos', re: /hotel|hostal|motel|alojamiento|dormir|pension|albergue|hospedaje/, q: ['["tourism"~"^(hotel|motel|hostel|guest_house)$"]'] },
  restaurante: { uno: 'restaurante', varios: 'restaurantes', re: /restaurante|comer|cenar|almorzar|comida|hambre|menu del dia/, q: ['["amenity"~"^(restaurant|fast_food)$"]'] },
  cafeteria: { uno: 'cafetería', varios: 'cafeterías', re: /cafe\b|cafes\b|cafeteria|desayun|\bbar\b|\bbares\b|merendar/, q: ['["amenity"~"^(cafe|bar)$"]'] },
  parking: { uno: 'aparcamiento', varios: 'aparcamientos', re: /aparca|parking|estacionar/, q: ['["amenity"="parking"]["access"!~"^(private|customers)$"]'] },
  farmacia: { uno: 'farmacia', varios: 'farmacias', re: /farmacia/, q: ['["amenity"="pharmacy"]'] },
  hospital: { uno: 'hospital', varios: 'hospitales', re: /hospital|urgencia|centro de salud|ambulatorio|medico/, q: ['["amenity"~"^(hospital|clinic)$"]'] },
  super: { uno: 'supermercado', varios: 'supermercados', re: /supermercado|super\b|tienda|comprar/, q: ['["shop"~"^(supermarket|convenience)$"]'] },
  cajero: { uno: 'cajero', varios: 'cajeros', re: /cajero|banco|sacar dinero/, q: ['["amenity"="atm"]', '["amenity"="bank"]'] },
  aseo: { uno: 'aseo', varios: 'aseos', re: /\bbano|\baseo|servicios publicos|mear/, q: ['["amenity"="toilets"]'] },
  taller: { uno: 'taller', varios: 'talleres', re: /taller|mecanic|neumatic|pinchazo|rueda/, q: ['["shop"~"^(car_repair|tyres)$"]'] },
  policia: { uno: 'comisaría', varios: 'comisarías', re: /policia|guardia civil|comisaria|cuartel/, q: ['["amenity"="police"]'] },
};

export const COMBUSTIBLES = {
  gasoleoA: { nombre: 'diésel', campo: 'Precio Gasoleo A' },
  gasoleoPremium: { nombre: 'diésel premium', campo: 'Precio Gasoleo Premium' },
  g95: { nombre: 'gasolina 95', campo: 'Precio Gasolina 95 E5' },
  g98: { nombre: 'gasolina 98', campo: 'Precio Gasolina 98 E5' },
  glp: { nombre: 'autogás', campo: 'Precio Gases licuados del petróleo' },
};
const CLAVES_COMB = Object.keys(COMBUSTIBLES);

export const sinTildes = (t = '') => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// ───────────────── Zona de búsqueda: la ruta por delante o un círculo alrededor
// Devuelve { tipo, puntos (línea de la ruta por delante), desde (distancia ya recorrida) } o un círculo.
export function zona({ pos, ruta, donde, aPie, gas }) {
  if (donde === 'ruta' && ruta && pos) {
    // Punto de la ruta más cercano a ti (en el tramo que tienes por delante).
    let mejor = 0, dMin = Infinity;
    for (let i = 0; i < ruta.coords.length - 1; i++) {
      const pr = proyectar(pos, ruta.coords[i], ruta.coords[i + 1]);
      if (pr.d < dMin) { dMin = pr.d; mejor = i; }
    }
    const desde = ruta.acum[mejor];
    const alcance = aPie ? 2500 : gas ? 90000 : 60000;
    const indices = [];
    for (let i = mejor; i < ruta.coords.length && ruta.acum[i] - desde <= alcance; i++) indices.push(i);
    if (indices.length >= 2) {
      return { tipo: 'ruta', ruta, indices, desde, margen: aPie ? 300 : gas ? 2500 : 2000 };
    }
  }
  return { tipo: 'cerca', centro: pos, radio: aPie ? 1200 : gas ? 12000 : 6000 };
}

// Posición de un sitio respecto a la zona: { dist (lo que tienes que recorrer), desvio (lo que te apartas) }.
function medir(z, c) {
  if (z.tipo === 'cerca') { const d = distancia(z.centro, c); return { dist: d, desvio: d }; }
  const { ruta, indices } = z;
  let dMin = Infinity, en = 0;
  for (let k = 0; k < indices.length - 1; k++) {
    const i = indices[k], pr = proyectar(c, ruta.coords[i], ruta.coords[i + 1]);
    if (pr.d < dMin) { dMin = pr.d; en = ruta.acum[i] + (ruta.acum[i + 1] - ruta.acum[i]) * pr.t; }
  }
  return { dist: Math.max(0, en - z.desde) + dMin, desvio: dMin };
}

// Puntos de la ruta (uno cada ~1 km, como mucho 70) para la consulta de Overpass.
function linea(z) {
  const paso = Math.max(1, Math.ceil(z.indices.length / 70));
  const pts = z.indices.filter((_, k) => k % paso === 0).map((i) => z.ruta.coords[i]);
  const ult = z.ruta.coords[z.indices[z.indices.length - 1]];
  if (pts[pts.length - 1] !== ult) pts.push(ult);
  return pts;
}
const caja = (z) => {
  if (z.tipo === 'cerca') {
    const dLat = z.radio / 111000, dLon = z.radio / (111000 * Math.cos((z.centro[1] * Math.PI) / 180));
    return [z.centro[0] - dLon, z.centro[1] - dLat, z.centro[0] + dLon, z.centro[1] + dLat];
  }
  const m = z.margen / 90000;
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const i of z.indices) { const [x, y] = z.ruta.coords[i]; a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }
  return [a - m * 1.6, b - m, c + m * 1.6, d + m];
};

// ───────────────── OpenStreetMap (Overpass)
const escapar = (t) => String(t).replace(/[\\"]/g, '').slice(0, 60);
// Filtro extra («cuisine=pizza», «diet:vegetarian=yes»…) que puede proponer la IA.
const filtroExtra = (extra = []) => extra.filter((f) => f && f.clave && f.valor)
  .map((f) => `["${escapar(f.clave)}"~"${escapar(f.valor)}",i]`).join('');

async function overpass(consulta) {
  let ultimo;
  for (const url of OVERPASS) {
    try {
      const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: consulta }) });
      if (!r.ok) { ultimo = new Error('Overpass ' + r.status); continue; }
      return (await r.json()).elements || [];
    } catch (e) { ultimo = e; }
  }
  throw ultimo || new Error('Sin conexión con OpenStreetMap');
}

export async function buscarOSM({ cat, z, extra, nombre }) {
  const C = CATEGORIAS[cat];
  const filtros = C ? C.q : [''];
  const ex = filtroExtra(extra);
  if (!C && !ex) return [];
  const donde = z.tipo === 'cerca'
    ? `(around:${Math.round(z.radio)},${z.centro[1].toFixed(5)},${z.centro[0].toFixed(5)})`
    : `(around:${z.margen},${linea(z).map((p) => `${p[1].toFixed(5)},${p[0].toFixed(5)}`).join(',')})`;
  const partes = filtros.map((f) => `nwr${f}${ex}${donde};`).join('');
  const els = await overpass(`[out:json][timeout:25];(${partes});out center tags 300;`);
  const re = nombre ? new RegExp(sinTildes(nombre).replace(/[^a-z0-9 ]/g, '').trim().split(/\s+/).join('|'), 'i') : null;
  const lista = [];
  for (const e of els) {
    const t = e.tags || {};
    const c = e.type === 'node' ? [e.lon, e.lat] : e.center ? [e.center.lon, e.center.lat] : null;
    if (!c) continue;
    const titulo = t.name || t.brand || t.operator || (C ? C.uno[0].toUpperCase() + C.uno.slice(1) : 'Sitio');
    if (re && !re.test(sinTildes(`${t.name || ''} ${t.brand || ''} ${t.operator || ''} ${t.cuisine || ''}`))) continue;
    const m = medir(z, c);
    if (z.tipo === 'ruta' && m.desvio > z.margen * 1.3) continue;
    lista.push({ titulo, coords: c, ...m, detalle: detalleOSM(t), tipo: t.tourism || t.amenity || t.shop || '', estrellas: +t.stars || null,
      sinNombre: !t.name && !t.brand });
  }
  return lista;
}

function detalleOSM(t) {
  const tipos = { hotel: 'Hotel', motel: 'Motel', hostel: 'Albergue', guest_house: 'Pensión/hostal', restaurant: 'Restaurante', fast_food: 'Comida rápida',
    cafe: 'Cafetería', bar: 'Bar', services: 'Área de servicio', rest_area: 'Área de descanso' };
  return [tipos[t.tourism || t.amenity || t.highway], t.stars && `${t.stars}★`, t.cuisine && t.cuisine.replace(/;/g, ', '),
    t['addr:street'] && [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' '), t['addr:city'], t.opening_hours === '24/7' ? '24 h' : null]
    .filter(Boolean).join(' · ');
}

// ───────────────── Gasolineras con precio (Geoportal de Gasolineras del Ministerio, datos abiertos)
const num = (s) => { const n = parseFloat(String(s || '').replace(',', '.')); return isFinite(n) && n > 0 ? n : null; };
const coord = (s) => { const n = parseFloat(String(s || '').replace(',', '.')); return isFinite(n) && n !== 0 ? n : null; }; // en España casi todas las longitudes son negativas
let gasolineras = null; // { fecha, l: [[lon, lat, rótulo, dirección, municipio, horario, [precios…]]] }

async function descargarMinisterio() {
  // En la app Android se pide por el HTTP nativo (sin CORS); en el navegador, con fetch.
  if (HttpNativo) {
    const r = await HttpNativo.get({ url: MINISTERIO, headers: { Accept: 'application/json' }, connectTimeout: 20000, readTimeout: 60000 });
    if (r.status !== 200) throw new Error('Ministerio ' + r.status);
    return typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  }
  const r = await fetch(MINISTERIO, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error('Ministerio ' + r.status);
  return r.json();
}

export async function cargarGasolineras() {
  const SEIS_HORAS = 6 * 3600e3;
  if (gasolineras && Date.now() - gasolineras.fecha < SEIS_HORAS) return gasolineras;
  const guardado = await kvLeer('gasolineras').catch(() => null);
  if (guardado && Date.now() - guardado.fecha < SEIS_HORAS) return (gasolineras = guardado);
  try {
    const j = await descargarMinisterio();
    const l = [];
    for (const e of j.ListaEESSPrecio || []) {
      if (e['Tipo Venta'] && e['Tipo Venta'] !== 'P') continue; // solo venta al público
      const lat = coord(e.Latitud), lon = coord(e['Longitud (WGS84)']);
      if (!lat || !lon) continue;
      l.push([lon, lat, (e['Rótulo'] || '').trim(), (e['Dirección'] || '').trim(), (e.Municipio || '').trim(), (e.Horario || '').trim(),
        CLAVES_COMB.map((k) => num(e[COMBUSTIBLES[k].campo]))]);
    }
    if (l.length < 1000) throw new Error('Lista de gasolineras incompleta');
    gasolineras = { fecha: Date.now(), l };
    kvGuardar('gasolineras', gasolineras).catch(() => {});
    return gasolineras;
  } catch (e) {
    if (guardado) return (gasolineras = guardado); // mejor precios de ayer que ninguno
    throw e;
  }
}

const bonito = (t) => t.toLowerCase().replace(/(^|[\s(\-/.])\S/g, (x) => x.toUpperCase());

export async function buscarGasolineras({ z, combustible = 'gasoleoA', nombre }) {
  const datos = await cargarGasolineras();
  const k = Math.max(0, CLAVES_COMB.indexOf(combustible));
  const [a, b, c, d] = caja(z);
  const re = nombre ? new RegExp(sinTildes(nombre).replace(/[^a-z0-9 ]/g, '').trim().split(/\s+/).join('|'), 'i') : null;
  const lista = [];
  for (const g of datos.l) {
    if (g[0] < a || g[0] > c || g[1] < b || g[1] > d) continue;
    const precio = g[6][k];
    if (!precio) continue; // no vende ese combustible
    if (re && !re.test(sinTildes(g[2]))) continue;
    const m = medir(z, [g[0], g[1]]);
    if (z.tipo === 'ruta' ? m.desvio > z.margen : m.dist > z.radio) continue;
    lista.push({ titulo: bonito(g[2]) || 'Gasolinera', coords: [g[0], g[1]], precio, ...m,
      detalle: [bonito(g[3]), bonito(g[4]), /L-D: 00:00-24:00/.test(g[5]) ? '24 h' : g[5]].filter(Boolean).join(' · ') });
  }
  return lista;
}

// ───────────────── Ordenar: lo más cerca y lo más barato
// Coste de verdad de repostar: 40 litros al precio de la gasolinera + los kilómetros de más (ida y vuelta
// si te desvías, o la distancia si buscas cerca) a 0,12 €/km. Así una gasolinera 2 céntimos más barata
// a 15 km no gana a la que tienes al lado.
export function ordenar(lista, z) {
  if (!lista.length) return [];
  const conPrecio = lista.filter((s) => s.precio);
  if (conPrecio.length) {
    const extra = (s) => (z.tipo === 'ruta' ? s.desvio * 2 : s.dist) / 1000;
    conPrecio.forEach((s) => (s.coste = s.precio * 40 + extra(s) * 0.12));
    const porCoste = [...conPrecio].sort((x, y) => x.coste - y.coste);
    const barata = [...conPrecio].sort((x, y) => x.precio - y.precio || x.dist - y.dist)[0];
    const cercana = [...conPrecio].sort((x, y) => x.dist - y.dist)[0];
    const elegidas = [];
    const poner = (s, etiqueta) => { if (!s) return; const ya = elegidas.find((e) => e === s); if (ya) ya.etiquetas.push(etiqueta); else elegidas.push(Object.assign(s, { etiquetas: [etiqueta] })); };
    poner(porCoste[0], 'mejor opción');
    poner(barata, 'mejor precio');
    poner(cercana, 'más cerca');
    for (const s of porCoste) { if (elegidas.length >= 5) break; if (!elegidas.includes(s)) { s.etiquetas = []; elegidas.push(s); } }
    return elegidas;
  }
  // Sin precios: por cercanía (los que no tienen nombre, al final), y en alojamientos se prefieren
  // hostales y pensiones a igualdad de distancia porque suelen ser más baratos.
  const barato = (s) => (/^(guest_house|hostel|motel)$/.test(s.tipo) ? -800 : 0) + (s.estrellas >= 4 ? 1500 : 0);
  return [...lista].sort((x, y) => (x.sinNombre - y.sinNombre) || (x.dist + barato(x)) - (y.dist + barato(y)))
    .slice(0, 5).map((s, i) => Object.assign(s, { etiquetas: i === 0 ? ['más cerca'] : [] }));
}

// Búsqueda completa. Si en la ruta no hay nada, prueba cerca; si cerca no hay nada, amplía el radio.
export async function buscar({ cat, extra, nombre, donde, pos, ruta, aPie, combustible }) {
  const gas = cat === 'gasolinera';
  let z = zona({ pos, ruta, donde, aPie, gas });
  const una = async (z) => {
    if (gas) {
      try { return { lista: await buscarGasolineras({ z, combustible, nombre }), precios: true }; }
      catch (e) { console.warn('Precios del Ministerio no disponibles', e); }
    }
    return { lista: await buscarOSM({ cat, z, extra, nombre }), precios: false };
  };
  // Siempre se intenta tener al menos 3 para comparar: si hay menos, se amplía la zona
  // (cerca: radio ×2,5 hasta ~75 km; en ruta: pasillo más ancho y, si aun así no hay, alrededor).
  let r = await una(z);
  for (let i = 0; r.lista.length < 3 && i < 2; i++) {
    z = z.tipo === 'cerca' ? { ...z, radio: z.radio * 2.5 } : { ...z, margen: z.margen * 2.5 };
    const r2 = await una(z);
    if (r2.lista.length > r.lista.length) r = r2;
  }
  if (r.lista.length < 3 && z.tipo === 'ruta') {
    const zc = zona({ pos, ruta: null, donde: 'cerca', aPie, gas });
    const r2 = await una({ ...zc, radio: zc.radio * 2.5 });
    if (r2.lista.length > r.lista.length) { r = r2; z = { ...zc, radio: zc.radio * 2.5 }; }
  }
  const comparadas = r.lista.length;
  return { ...r, z, comparadas, fechaPrecios: r.precios ? gasolineras?.fecha : null, lista: ordenar(r.lista, z) };
}
