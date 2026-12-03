// ATLAS · capas de tráfico de la DGT (datos abiertos, CC BY, sin clave; no cubren Cataluña ni País Vasco):
//  · Incidencias: cortes, obras, accidentes, retenciones y avisos de cadenas (DATEX II, cada pocos minutos).
//  · Cámaras: ~1.900 cámaras; al tocar una se ve su última imagen.
// Con ruta activa, la voz de alertas avisa de cortes y accidentes por delante.
import { registrar, mostrarInfo, porDelante, yaDicha, apuntarDicha, kmHablados } from './indice.js';
import { pedirTexto } from '../tiempo.js';
import { kvLeer, kvGuardar } from '../almacen.js';

const INCIDENCIAS = 'https://nap.dgt.es/datex2/v3/dgt/SituationPublication/datex2_v37.xml';
const CAMARAS = 'https://nap.dgt.es/datex2/v3/dgt/DevicePublication/camaras_datex2_v37.xml';
const vacio = { type: 'FeatureCollection', features: [] };
const horaCorta = (t) => new Date(t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
const XSI = 'http://www.w3.org/2001/XMLSchema-instance';

// Elementos por nombre local, sin depender de los prefijos (sit:, loc:, com:, lse:…).
const todos = (el, n) => [...el.getElementsByTagNameNS('*', n)];
const txt = (el, n) => el.getElementsByTagNameNS('*', n)[0]?.textContent?.trim() || '';
const tipoXsi = (el) => (el.getAttributeNS(XSI, 'type') || el.getAttribute('xsi:type') || '').replace(/^.*:/, '');
const coordenadas = (el) => todos(el, 'pointCoordinates').map((p) => [+txt(p, 'longitude'), +txt(p, 'latitude')]).filter((c) => isFinite(c[0]) && isFinite(c[1]) && (c[0] || c[1]));

// ───────────────── Incidencias
const TEXTOS = {
  roadClosed: 'Carretera cortada', carriagewayClosures: 'Calzada cortada', laneClosures: 'Carril cortado', intermittentShortTermClosures: 'Cortes intermitentes',
  narrowLanes: 'Carriles estrechos', contraflow: 'Contraflujo', singleAlternateLineTraffic: 'Paso alternativo', useOfSpecifiedLanesOrCarriagewaysAllowed: 'Uso de carriles especiales',
  roadworks: 'Obras', maintenanceWork: 'Obras de mantenimiento', roadMaintenance: 'Obras', resurfacingWork: 'Asfaltado', constructionWork: 'Obras',
  accident: 'Accidente', vehicleObstruction: 'Vehículo detenido', brokenDownVehicle: 'Vehículo averiado', objectOnTheRoad: 'Objeto en la calzada', obstructionOnTheRoad: 'Obstáculo',
  animalPresence: 'Animales en la vía', congestion: 'Retención', heavyTraffic: 'Tráfico denso', stationaryTraffic: 'Tráfico detenido', queuingTraffic: 'Retención', slowTraffic: 'Tráfico lento',
  snowChainsMandatory: 'Cadenas obligatorias', snowChainsOrTyresRecommended: 'Cadenas recomendadas', winterEquipmentManagement: 'Equipamiento de invierno',
  snow: 'Nieve', ice: 'Hielo', fog: 'Niebla', heavyRain: 'Lluvia intensa', flooding: 'Inundación', strongWinds: 'Viento fuerte', publicEvent: 'Evento', majorEvent: 'Evento',
  poorEnvironment: 'Mal tiempo', badWeather: 'Mal tiempo', incident: 'Incidencia',
};
const DIRECCION = { northBound: 'hacia el norte', southBound: 'hacia el sur', eastBound: 'hacia el este', westBound: 'hacia el oeste', northEastBound: 'hacia el noreste',
  northWestBound: 'hacia el noroeste', southEastBound: 'hacia el sureste', southWestBound: 'hacia el suroeste', bothWays: 'ambos sentidos', allDirections: 'ambos sentidos' };

export function leerIncidencias(xml, ahora = Date.now()) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('XML de la DGT ilegible');
  const features = [];
  for (const r of todos(doc, 'situationRecord')) {
    if (/suspended|inactive/i.test(txt(r, 'validityStatus'))) continue;
    const fin = Date.parse(txt(r, 'overallEndTime')) || 0;
    if (fin && fin < ahora) continue;
    const cs = coordenadas(r); if (!cs.length) continue;
    const tipo = tipoXsi(r);
    // El detalle más concreto que traiga el registro.
    const detalle = ['roadOrCarriagewayOrLaneManagementType', 'roadMaintenanceType', 'vehicleObstructionType', 'obstructionType', 'animalPresenceType',
      'abnormalTrafficType', 'winterEquipmentManagementType', 'poorEnvironmentType', 'weatherRelatedRoadConditionType', 'accidentType', 'publicEventType',
      'causeType', 'genericSituationRecordName'].map((n) => txt(r, n)).find(Boolean) || tipo;
    const causa = txt(r, 'causeType');
    const clase = /roadClosed|carriagewayClosures/.test(detalle) ? 'corte'
      : /accident/i.test(detalle + causa + tipo) ? 'accidente'
      : /Closures|narrowLanes|contraflow|singleAlternate/.test(detalle) ? 'carril'
      : /roadworks|maintenance|resurfacing|construction|Roadworks|MaintenanceWorks/i.test(detalle + causa + tipo) ? 'obras'
      : /congestion|queu|stationary|slow|heavyTraffic|AbnormalTraffic/i.test(detalle + tipo) ? 'retencion'
      : /snow|ice|winter|fog|rain|flood|wind|Poor|Winter|Conditions/i.test(detalle + tipo) ? 'meteo'
      : /Obstruction|obstruction|object|animal|vehicle/i.test(detalle + tipo) ? 'obstaculo' : 'otro';
    const via = txt(r, 'roadName'), pk = txt(r, 'kilometerPoint');
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: cs[0] }, properties: {
      id: r.getAttribute('id') || `${cs[0]}`, clase, titulo: TEXTOS[detalle] || TEXTOS[causa] || detalle.replace(/([A-Z])/g, ' $1').toLowerCase(),
      via, pk: pk ? (+pk).toFixed(1).replace('.', ',') : '', sentido: DIRECCION[txt(r, 'tpegDirection')] || '',
      lugar: [txt(r, 'municipality'), txt(r, 'province')].filter(Boolean).join(', '),
      inicio: Date.parse(txt(r, 'overallStartTime')) || 0, fin } });
  }
  return { type: 'FeatureCollection', features };
}

let incid = { datos: vacio, t: 0 }, tIncid = null, clicIncid = false;
async function cargarIncidencias(forzar = false) {
  if (!forzar && Date.now() - incid.t < 4 * 60e3) return incid;
  incid = { datos: leerIncidencias(await pedirTexto(INCIDENCIAS, 40000)), t: Date.now() };
  return incid;
}

const textoIncidencia = (p) => [p.titulo + (p.via ? ` en la ${p.via}` : '') + (p.pk ? `, kilómetro ${p.pk}` : '') + (p.sentido ? `, ${p.sentido}` : '') + '.',
  p.lugar ? p.lugar + '.' : '', p.inicio ? `Desde ${new Date(p.inicio).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` + (p.fin ? `, hasta ${new Date(p.fin).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.` : '.') : '']
  .filter(Boolean).join(' ');

function pintarIncidencias(c) {
  const { map, modo, paleta: p } = c;
  if (!map.getSource('cl-dgt')) map.addSource('cl-dgt', { type: 'geojson', data: incid.datos, attribution: 'Tráfico © DGT' });
  if (map.getLayer('cl-dgt')) return;
  const noche = modo === 'nocturno';
  const color = ['match', ['get', 'clase'], ['corte', 'accidente'], noche ? '#ff2a10' : '#ff3b2f', ['carril', 'obras', 'obstaculo'], noche ? '#b0300f' : '#ffb000',
    ['retencion', 'meteo'], noche ? '#8a2412' : '#ff8a1a', p.texto];
  map.addLayer({ id: 'cl-dgt', type: 'circle', source: 'cl-dgt', minzoom: 5, paint: {
    'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, ['match', ['get', 'clase'], ['corte', 'accidente'], 3.5, 2.2], 13, ['match', ['get', 'clase'], ['corte', 'accidente'], 9, 6]],
    'circle-color': p.fondo, 'circle-stroke-color': color, 'circle-stroke-width': ['match', ['get', 'clase'], ['corte', 'accidente'], 3, 2] } });
  map.addLayer({ id: 'cl-dgt-letra', type: 'symbol', source: 'cl-dgt', minzoom: 11, layout: {
    'text-field': ['match', ['get', 'clase'], 'corte', '✕', 'accidente', '!', 'obras', 'O', 'carril', '‖', 'retencion', 'R', 'meteo', '*', ''],
    'text-font': ['Noto Sans Bold'], 'text-size': 10, 'text-allow-overlap': true },
  paint: { 'text-color': color } });
  if (!clicIncid) {
    clicIncid = true;
    map.on('click', 'cl-dgt', (e) => {
      const q = e.features?.[0]?.properties; if (!q) return;
      mostrarInfo(`DGT · ${q.titulo.toUpperCase()}`, textoIncidencia(q));
    });
  }
}

registrar({
  id: 'dgt', grupo: 'TRÁFICO', nombre: 'Incidencias DGT', nota: 'Cortes, obras, accidentes, retenciones y cadenas, en tiempo real. Sin Cataluña ni País Vasco.',
  info: () => incid.t ? `${incid.datos.features.length} incidencias · ${horaCorta(incid.t)} · DGT` : 'Cargando…',
  async encender(c) {
    pintarIncidencias(c);
    await cargarIncidencias(true);
    c.map.getSource('cl-dgt')?.setData(incid.datos); c.repintarMenu();
    clearInterval(tIncid);
    tIncid = setInterval(async () => { try { await cargarIncidencias(true); c.map.getSource('cl-dgt')?.setData(incid.datos); } catch {} }, 5 * 60e3);
  },
  reponer: (c) => pintarIncidencias(c),
  apagar({ map }) {
    clearInterval(tIncid);
    for (const id of ['cl-dgt-letra', 'cl-dgt']) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource('cl-dgt')) map.removeSource('cl-dgt');
  },
  // Con ruta activa: cortes, accidentes y retenciones por delante (aunque la capa esté apagada).
  siempre(c) {
    const vigilar = async () => {
      if (c.A.alertasMeteo === false || !c.ruta() || !c.pos()) return;
      try { await cargarIncidencias(); } catch { return; }
      const graves = incid.datos.features.filter((f) => ['corte', 'accidente', 'retencion', 'carril'].includes(f.properties.clase) && (!f.properties.inicio || f.properties.inicio < Date.now() + 3600e3));
      for (const { item, dist } of porDelante(c.ruta(), c.pos(), graves, (f) => f.geometry.coordinates, 120, 150).slice(0, 3)) {
        const q = item.properties, id = 'dgt:' + q.id;
        if (yaDicha(id) || (q.clase === 'carril' && dist > 30000)) continue;
        c.alerta(`${q.titulo.toLowerCase()} en su ruta${q.via ? `, ${q.via}` : ''}, a ${kmHablados(dist)}.`);
        apuntarDicha(id, (q.fin || Date.now() + 6 * 3600e3));
      }
    };
    setInterval(vigilar, 3 * 60e3);
    setTimeout(vigilar, 45e3);
  },
});

// ───────────────── Cámaras
export function leerCamaras(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('XML de cámaras ilegible');
  const features = [];
  for (const d of todos(doc, 'device')) {
    const url = txt(d, 'deviceUrl');
    if (!url || (txt(d, 'typeOfDevice') && txt(d, 'typeOfDevice') !== 'camera')) continue;
    const cs = coordenadas(d); if (!cs.length) continue;
    const pk = txt(d, 'kilometerPoint');
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: cs[0] }, properties: {
      url, via: txt(d, 'roadName'), pk: pk ? (+pk).toFixed(1).replace('.', ',') : '', sentido: DIRECCION[txt(d, 'tpegDirection')] || '',
      lugar: [txt(d, 'municipality'), txt(d, 'province')].filter(Boolean).join(', ') } });
  }
  return { type: 'FeatureCollection', features };
}

let camaras = { datos: vacio, t: 0 }, clicCamaras = false;
async function cargarCamaras() {
  // La lista de cámaras casi no cambia: se guarda en el móvil una semana.
  const guardada = await kvLeer('camaras-dgt').catch(() => null);
  if (guardada && Date.now() - guardada.t < 7 * 86400e3 && guardada.datos.features.length) { camaras = guardada; return camaras; }
  camaras = { datos: leerCamaras(await pedirTexto(CAMARAS, 40000)), t: Date.now() };
  kvGuardar('camaras-dgt', camaras).catch(() => {});
  return camaras;
}

function pintarCamaras(c) {
  const { map, paleta: p } = c;
  if (!map.getSource('cl-camaras')) map.addSource('cl-camaras', { type: 'geojson', data: camaras.datos, attribution: 'Cámaras © DGT' });
  if (map.getLayer('cl-camaras')) return;
  map.addLayer({ id: 'cl-camaras', type: 'circle', source: 'cl-camaras', minzoom: 8, paint: {
    'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 2.5, 14, 6], 'circle-color': p.textoFuerte, 'circle-opacity': 0.9,
    'circle-stroke-color': p.fondo, 'circle-stroke-width': 1.5 } });
  if (!clicCamaras) {
    clicCamaras = true;
    map.on('click', 'cl-camaras', (e) => {
      const q = e.features?.[0]?.properties; if (!q) return;
      mostrarInfo(`CÁMARA · ${q.via || 'DGT'}${q.pk ? ' KM ' + q.pk : ''}`, [q.sentido ? 'Mira ' + q.sentido + '.' : '', q.lugar, 'Imagen de la DGT, se renueva cada pocos minutos.'].filter(Boolean).join(' '),
        q.url + (q.url.includes('?') ? '&' : '?') + 't=' + Date.now());
    });
  }
}

registrar({
  id: 'camaras', grupo: 'TRÁFICO', nombre: 'Cámaras de tráfico', nota: 'Cámaras de la DGT (desde zoom medio). Toca una para ver su imagen.',
  info: () => camaras.t ? `${camaras.datos.features.length} cámaras · lista del ${new Date(camaras.t).toLocaleDateString('es-ES')} · DGT` : 'Cargando…',
  async encender(c) {
    pintarCamaras(c);
    await cargarCamaras();
    c.map.getSource('cl-camaras')?.setData(camaras.datos); c.repintarMenu();
  },
  reponer: (c) => pintarCamaras(c),
  apagar({ map }) {
    if (map.getLayer('cl-camaras')) map.removeLayer('cl-camaras');
    if (map.getSource('cl-camaras')) map.removeSource('cl-camaras');
  },
});
