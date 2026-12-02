// ATLAS · navegación táctica. Lógica principal.
import { estilo, capasPropias, ponerDatos } from './mapa.js';
import { calcularRuta, progreso, iconoManiobra } from './ruta.js';
import { distancia, rumbo, formatoDistancia, formatoDuracion, hora, esDeNoche } from './geo.js';
import * as radares from './radares.js';
import * as registro from './registro.js';
import { ajustes, guardarAjustes } from './almacen.js';
import * as voz from './voz.js';
import { nativa, GeoNativo, Despierta, Enlace, HttpNativo } from './nativo.js';
import { analizar, resolver } from './enlace.js';
import * as pie from './pie.js';
import * as actualizacion from './actualizar.js';
import { mgrs, textoUtm, textoGrados } from './coords.js';
import * as capas from './capas.js';

const $ = (id) => document.getElementById(id);
const A = ajustes();
const params = new URLSearchParams(location.search);
// La dirección del PC puede venir en el enlace (?pc=…) para configurarlo en un toque.
if (params.get('pc')) { A.pc = params.get('pc'); guardarAjustes(A); }
// Abierta desde el propio servidor del PC (vista previa de ONIX o navegador del PC): las capas se piden ahí mismo.
const servidaPorPC = !nativa && /^https?:$/.test(location.protocol) && !/github\.io$/.test(location.hostname);
const pcCapas = () => A.pc || (servidaPorPC ? location.origin : '');
const vistaOnix = params.get('onix') === '1';

// ───────────────── Estado
let pos = null, precision = null, vel = 0, rumboActual = null, ultimoFix = null;
let siguiendo = true, ruta = null, destino = null, avisos = new Set(), desvios = 0, ultimoRecalculo = 0;
let modoActual = 'tactico', simulador = null, radarVisible = null;
// Modo A PIE: perfil peatonal, vista de águila o 3D, waypoints y vibración (ver pie.js).
let aPie = A.perfil === 'pie', wps = [], ultimoPr = null;

// ───────────────── Mapa
const map = new maplibregl.Map({
  container: 'mapa', style: estilo('tactico'), center: [-3.7038, 40.4168], zoom: 5.4,
  attributionControl: { compact: true }, pitchWithRotate: false, dragRotate: false, fadeDuration: 0,
});
map.on('style.load', () => { capasPropias(map, modoActual || 'tactico'); pie.capas(map, modoActual || 'tactico'); capas.aplicar(map, modoActual || 'tactico'); });
// Orientación: «rumbo» (el mapa gira con el coche), «norte» (norte arriba) o «libre» (girado a mano con dos dedos).
let orientacion = A.orientacion === 'norte' ? 'norte' : 'rumbo', ultimoToque = 0;
// Arrastrar el mapa deja de seguirte (para mirar otra cosa); a los 20 s sin tocar vuelve solo si vas en marcha.
map.on('dragstart', (e) => { if (!e.originalEvent) return; siguiendo = false; ultimoToque = Date.now(); $('b-centrar').classList.remove('oculto'); });
map.on('rotatestart', (e) => { if (e.originalEvent) { orientacion = 'libre'; pintarNorte(); } });
map.on('rotate', pintarNorte);
map.on('touchstart', () => { ultimoToque = Date.now(); });
function pintarNorte() {
  $('aguja').style.transform = `rotate(${-map.getBearing()}deg)`;
  $('aguja').style.transformOrigin = '12px 12px';
  $('norte-modo').textContent = { rumbo: 'RUMBO', norte: 'NORTE', libre: 'LIBRE' }[orientacion];
  $('b-norte').classList.toggle('libre', orientacion === 'libre');
}
function recentrar() { siguiendo = true; $('b-centrar').classList.add('oculto'); seguir(true); }

const elYo = document.createElement('div');
elYo.className = 'yo';
elYo.innerHTML = '<svg viewBox="0 0 32 32"><path d="M16 3 27 28 16 22 5 28Z" fill="currentColor" stroke="#000" stroke-width="1.5"/></svg>';
const marcador = new maplibregl.Marker({ element: elYo, rotationAlignment: 'map', pitchAlignment: 'map' });
const FLECHA = elYo.innerHTML;

// ───────────────── Coche / a pie
function ponerPerfil(p, avisar = true) {
  // Al bajarte del coche (de COCHE a A PIE) se apunta dónde lo has dejado.
  const aparcar = avisar && !aPie && p === 'pie' && pos && !simulador;
  aPie = p === 'pie'; A.perfil = aPie ? 'pie' : 'coche';
  if (aparcar) A.coche = { coords: pos, fecha: Date.now() };
  guardarAjustes(A);
  ponerDatos(map, 'puntos-pie', pie.geojsonPuntos(A));
  ponerDatos(map, 'rastro-pie', aPie ? pie.geojsonRastro() : { type: 'FeatureCollection', features: [] });
  $('hud-vel-ud').textContent = aPie ? 'MIN/KM' : 'KM/H';
  document.body.classList.toggle('pie', aPie);
  elYo.innerHTML = aPie ? pie.MARCADOR_PIE : FLECHA;
  elYo.classList.toggle('yo-pie', aPie);
  $('b-perfil').innerHTML = aPie ? ICONO_PIE : ICONO_COCHE;
  $('b-perfil').classList.toggle('activo', aPie);
  document.querySelectorAll('.sel-perfil button').forEach((b) => b.classList.toggle('activo', b.dataset.v === A.perfil));
  if (aPie) pie.activarBrujula(); else pie.pararBrujula();
  pie.ponerVista3d(map, aPie && !!A.vista3d);
  pie.rutaFina(map, aPie);
  $('b-vista').textContent = A.vista3d ? '3D' : '2D';
  if (!aPie) { ponerDatos(map, 'waypoints', { type: 'FeatureCollection', features: [] }); ponerDatos(map, 'linea-wp', pie.lineaWp()); }
  if (avisar) aviso(aPie ? (aparcar ? 'Modo a pie · posición del coche guardada' : 'Modo a pie') : 'Modo coche');
  pintarDatosPie();
  if (ruta && destino && avisar) irA(destino, true); // misma ruta con el otro perfil
  else if (siguiendo) seguir();
}
const ICONO_COCHE = '<svg viewBox="0 0 24 24"><path d="M4 16V12l2-5h12l2 5v4M4 16h16M4 16v2h3v-2M17 16v2h3v-2M4 12h16"/><circle cx="7.5" cy="14" r=".8"/><circle cx="16.5" cy="14" r=".8"/></svg>';
const ICONO_PIE = '<svg viewBox="0 0 24 24"><circle cx="13" cy="4" r="1.8"/><path d="M10 21l2-6-2-3 1-5 4 3h3M12 15l3 2v4M11 7l-3 3v3"/></svg>';

function ponerModo(m) {
  if (m === modoActual) return;
  modoActual = m;
  document.body.dataset.modo = m;
  map.setStyle(estilo(m), { diff: false }); // sin «diff» para que se vuelvan a poner ruta y radares
  $('b-noche').classList.toggle('activo', m === 'nocturno');
}
function modoAutomatico() {
  if (A.modo !== 'auto') return ponerModo(A.modo);
  const p = pos || [-3.7, 40.4];
  ponerModo(esDeNoche(p[1], p[0]) ? 'nocturno' : 'tactico');
}
modoAutomatico();
setInterval(modoAutomatico, 5 * 60000);
document.getElementById('velo').style.opacity = String(1 - (A.brillo || 1));

// ───────────────── Voz y pitidos (ver voz.js)
voz.configurar({ activa: A.voz, estilo: A.estiloVoz, nombre: A.nombreVoz });
voz.cargarGrabadas(); // frases grabadas con efecto de radio, si las hay
const decir = (texto, urgente) => voz.decir(texto, urgente);
const pitido = voz.pitido;
const hablarDistancia = (m) => m >= 950 ? `${(Math.round(m / 100) / 10).toString().replace('.', ',')} kilómetros` : `${Math.round(m / 50) * 50} metros`;

// ───────────────── Pantalla encendida
let bloqueo = null;
async function mantenerEncendida() {
  if (Despierta) { try { await Despierta.keepAwake(); } catch {} return; }
  try { if ('wakeLock' in navigator && !bloqueo) { bloqueo = await navigator.wakeLock.request('screen'); bloqueo.onrelease = () => (bloqueo = null); } } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { mantenerEncendida(); sincronizar(); } });
document.addEventListener('pointerdown', () => { mantenerEncendida(); voz.audio(); }, { once: false, passive: true });

// ───────────────── GPS
function gpsError(denegado) {
  $('st-gps').textContent = denegado ? 'GPS DENEGADO' : 'SIN GPS';
  $('st-gps').className = 'st apagado';
}
function arrancarGPS() {
  if (GeoNativo) {
    let llego = false;
    // Sigue recibiendo posiciones con la pantalla apagada o en otra app (notificación fija de Android).
    GeoNativo.addWatcher({
      backgroundTitle: 'ATLAS en marcha', backgroundMessage: 'Navegación y registro del recorrido activos',
      requestPermissions: true, stale: false, distanceFilter: 0,
    }, (l, e) => {
      if (e) {
        if (e.code === 'NOT_AUTHORIZED') return gpsError(true);
        if (!llego) gpsWeb(); // si el GPS nativo falla, se usa el del WebView
        return;
      }
      if (!l || simulador) return;
      llego = true;
      nuevaPosicion([l.longitude, l.latitude], l.speed, l.bearing, l.accuracy ?? 10, l.time || Date.now());
    }).catch(() => gpsWeb());
    return;
  }
  gpsWeb();
}
let gpsWebActivo = false;
function gpsWeb() {
  if (gpsWebActivo) return; gpsWebActivo = true;
  if (!('geolocation' in navigator)) return aviso('Este navegador no tiene GPS');
  navigator.geolocation.watchPosition((p) => {
    if (simulador) return;
    nuevaPosicion([p.coords.longitude, p.coords.latitude], p.coords.speed, p.coords.heading, p.coords.accuracy, p.timestamp);
  }, (e) => gpsError(e.code === 1), { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
}

let malas = 0, avisadaAproximada = false;
async function nuevaPosicion(p, velocidad, rumboGps, acc, t) {
  // Posiciones muy imprecisas (de antenas, no del GPS) se ignoran si hace poco hubo una buena.
  if (acc > 300) {
    $('st-gps').textContent = `GPS APROX ±${Math.round(acc)} M`; $('st-gps').className = 'st';
    if (++malas >= 4 && !avisadaAproximada) {
      avisadaAproximada = true;
      aviso('Ubicación aproximada: en Ajustes del móvil › Aplicaciones › ATLAS › Ubicación, activa «Usar ubicación precisa»');
    }
    if (pos && precision != null && precision < 100 && t - ultimoFix < 30000) return;
  } else malas = 0;
  const previa = pos, tPrevio = ultimoFix;
  pos = p; precision = acc; ultimoFix = t;
  // Velocidad: la del GPS o, si no la da, la calculada entre puntos.
  if (velocidad != null && !isNaN(velocidad)) vel = Math.max(0, velocidad);
  else if (previa && tPrevio) vel = distancia(previa, p) / Math.max(0.5, (t - tPrevio) / 1000);
  // Rumbo: el del GPS en marcha o el del desplazamiento.
  if (rumboGps != null && !isNaN(rumboGps) && vel > 1.5) rumboActual = rumboGps;
  else if (previa && distancia(previa, p) > 8) rumboActual = rumbo(previa, p);

  $('st-gps').textContent = `GPS ±${Math.round(acc)} M`;
  $('st-gps').className = 'st ' + (acc < 30 ? 'ok' : '');
  marcador.setLngLat(p); if (!marcador._map) marcador.addTo(map);
  if (!aPie && rumboActual != null) marcador.setRotation(rumboActual);
  // A pie: rastro de lo andado (las posiciones simuladas no cuentan).
  if (aPie && !simulador && pie.anotar(p, t, acc)) ponerDatos(map, 'rastro-pie', pie.geojsonRastro());
  const kmh = Math.round(vel * 3.6);
  $('hud-vel').textContent = kmh; $('sg-vel').textContent = kmh;
  pintarDatosPie();
  $('hud-rumbo').textContent = rumboActual == null ? '---' : String(Math.round(rumboActual)).padStart(3, '0') + '°';

  if (siguiendo) seguir();
  if (ruta) guiar();
  if (A.radares && !aPie) vigilarRadares();
  // Las posiciones simuladas no se graban: las pruebas en casa no llegan a Cortex.
  const ev = simulador ? null : await registro.punto(p, vel, t, A.autoRegistro);
  if (ev === 'inicio') { aviso('Registro de recorrido iniciado'); pintarRec(); }
  if (ev === 'fin') { aviso('Recorrido guardado'); pintarRec(); sincronizar(); }
  if (registro.estado()) ponerDatos(map, 'rastro', { type: 'Feature', geometry: { type: 'LineString',
    coordinates: registro.estado().puntos.map((q) => [q[1], q[0]]) } });
}

let primerCentrado = true;
function seguir(ya) {
  if (!pos) return;
  const z = ruta ? Math.max(14.6, 17.4 - vel / 11) : Math.max(14, 16.5 - vel / 14);
  const alto = window.innerHeight;
  const bearing = orientacion === 'norte' ? 0 : orientacion === 'libre' ? map.getBearing()
    : (rumboActual != null && vel > 1.5 ? rumboActual : map.getBearing());
  // Navegando, tu flecha va en el tercio de abajo para ver más carretera; sin ruta, en el centro.
  const padding = ruta ? { top: alto * 0.42, bottom: 90, left: 0, right: 0 } : { top: 40, bottom: 90, left: 0, right: 0 };
  // A pie: vista de águila (cenital, zoom que se acerca solo antes de cada giro) o 3D esquemática (ver pie.js).
  const vista = aPie
    ? pie.vista({ pos, orientacion, bearingMapa: map.getBearing(), rumbo: pie.rumboVista(rumboActual, vel),
        hastaGiro: ruta && ultimoPr ? ultimoPr.hastaManiobra : null, vista3d: !!A.vista3d, navegando: !!ruta })
    : { center: pos, zoom: z, bearing, pitch: ruta ? 52 : 35, padding };
  // La primera posición (o al recentrar) salta directa: nada de un viaje lento desde el mapa de España.
  if (primerCentrado || ya === true) { primerCentrado = false; map.jumpTo(vista); return; }
  // Mientras tocas el mapa (zoom o giro con dos dedos) no se le mueve por debajo.
  if (Date.now() - ultimoToque < 3000) return;
  map.easeTo({ ...vista, duration: 900, easing: (x) => x });
}
setInterval(() => {
  if (!siguiendo && pos && ruta && Date.now() - ultimoToque > 20000) recentrar();
}, 2000);

// ───────────────── Navegación
async function irA(lugar, cambioPerfil = false) {
  cerrarPaneles();
  const origen = pos || map.getCenter().toArray();
  if (!pos) aviso('Sin GPS: la ruta sale del centro del mapa');
  try {
    ruta = await calcularRuta(origen, lugar.coords, vel > 3 ? rumboActual : null, A.perfil);
  } catch (e) { return aviso(e.message); }
  destino = lugar; avisos = new Set(); desvios = 0; ultimoPr = null;
  ponerWaypoints();
  ponerDatos(map, 'ruta', { type: 'Feature', geometry: { type: 'LineString', coordinates: ruta.coords } });
  ponerDatos(map, 'destino', { type: 'Feature', geometry: { type: 'Point', coordinates: lugar.coords } });
  if (!lugar.fijo) A.recientes = [lugar, ...A.recientes.filter((r) => r.nombre !== lugar.nombre)].slice(0, 8); guardarAjustes(A);
  if (!simulador && !cambioPerfil && !registro.estado()) { registro.empezar(Date.now(), lugar.nombre); pintarRec(); }
  $('maniobra').classList.remove('oculto'); $('hud-eta').classList.remove('oculto'); $('hud').classList.add('navegando');
  siguiendo = true; $('b-centrar').classList.add('oculto');
  if (!pos) { const b = new maplibregl.LngLatBounds(); ruta.coords.forEach((c) => b.extend(c)); map.fitBounds(b, { padding: 80 }); }
  guiar();
  decir(voz.mensaje('ruta', { lugar: lugar.nombre.split(',')[0], distancia: hablarDistancia(ruta.total),
    tiempo: formatoDuracion(ruta.duracion).replace('h', 'horas').replace('min', 'minutos'), primera: ruta.pasos[0]?.texto }), true);
}

function terminarRuta(llegada = false) {
  ruta = null; destino = null; wps = []; ultimoPr = null;
  ponerDatos(map, 'waypoints', { type: 'FeatureCollection', features: [] }); ponerDatos(map, 'linea-wp', pie.lineaWp());
  if (llegada && aPie) pie.vibrar('llegada');
  ponerDatos(map, 'ruta', { type: 'FeatureCollection', features: [] });
  ponerDatos(map, 'destino', { type: 'FeatureCollection', features: [] });
  $('maniobra').classList.add('oculto'); $('hud-eta').classList.add('oculto'); $('hud').classList.remove('navegando');
  if (llegada) { decir(voz.mensaje('llegada'), true); aviso('Destino alcanzado'); }
  if (simulador && !llegada) pararSimulador();
}

function guiar() {
  const pr = progreso(ruta, pos || ruta.coords[0]);
  const paso = pr.paso, m = pr.hastaManiobra;
  ultimoPr = pr;
  if (aPie) {
    pintarWaypoint(pr);
    // Llegada y tiempo con TU ritmo de las últimas calles (si no hay, el del servidor de rutas).
    const rt = pie.ritmo();
    if (rt) { const s = (pr.restante / 1000) * rt; $('hud-llegada').textContent = hora(new Date(Date.now() + s * 1000)); $('hud-tiempo').textContent = formatoDuracion(s); }
  }
  $('mn-icono').innerHTML = iconoManiobra(paso); $('sg-icono').innerHTML = iconoManiobra(paso);
  $('mn-dist').textContent = formatoDistancia(m); $('sg-dist').textContent = formatoDistancia(m);
  $('mn-texto').textContent = paso.texto;
  const luego = pr.despues && pr.despues.inicio - paso.inicio < 400;
  $('mn-luego').classList.toggle('oculto', !luego);
  if (luego) $('mn-luego-icono').innerHTML = iconoManiobra(pr.despues);
  $('hud-llegada').textContent = hora(new Date(Date.now() + pr.segundosRestantes * 1000));
  $('hud-restante').textContent = formatoDistancia(pr.restante);
  $('hud-tiempo').textContent = formatoDuracion(pr.segundosRestantes);

  if (!pos) return;
  // Llegada
  if (pr.restante < (aPie ? 12 : 30) || (paso.maneuver.type === 'arrive' && m < (aPie ? 10 : 25))) return terminarRuta(true);
  // Desvío: tres posiciones seguidas lejos de la ruta → recalcular.
  const margen = aPie ? 25 + Math.min(precision || 10, 30) : 45 + Math.min(precision || 10, 40);
  desvios = pr.desvio > margen ? desvios + 1 : 0;
  if (desvios >= 3 && Date.now() - ultimoRecalculo > 10000) { recalcular(); return; }
  if (aPie) return guiarAPie(pr);
  // Avisos de voz por umbrales (dependen de la velocidad).
  const k = pr.indicePaso, v = Math.max(vel, 8);
  const llega = paso.maneuver.type === 'arrive';
  const anuncio = (dist) => voz.mensaje(llega ? 'llegaras' : 'maniobra', { distancia: hablarDistancia(dist), metros: dist, texto: paso.texto, paso });
  let previo = k - 1; while (previo > 0 && ruta.pasos[previo].menor) previo--;
  const tramo = paso.inicio - (ruta.pasos[previo]?.inicio ?? 0);
  if (tramo > 1800 && m <= Math.max(1000, v * 45) && m > Math.max(300, v * 18) && !avisos.has(k + 'l')) {
    avisos.add(k + 'l'); decir(anuncio(m));
  } else if (m <= Math.max(250, v * 15) && m > Math.max(35, v * 4) && !avisos.has(k + 'c')) {
    avisos.add(k + 'c'); avisos.add(k + 'l'); decir(anuncio(m));
  } else if (m <= Math.max(35, v * 4) && !avisos.has(k + 'a') && paso.maneuver.type !== 'arrive') {
    avisos.add(k + 'a'); avisos.add(k + 'c'); avisos.add(k + 'l'); decir(voz.mensaje('ahora', { texto: paso.texto, paso }));
  }
}

// A pie: avisos a distancias fijas (150 / 40 / 12 m) con voz y vibración según el lado del giro.
function guiarAPie(pr) {
  const paso = pr.paso, m = pr.hastaManiobra, k = pr.indicePaso;
  const llega = paso.maneuver.type === 'arrive';
  const lado = pie.lado(paso);
  const anuncio = (dist) => voz.mensaje(llega ? 'llegaras' : 'maniobra', { distancia: hablarDistancia(dist), metros: dist, texto: paso.texto, paso });
  let previo = k - 1; while (previo > 0 && ruta.pasos[previo].menor) previo--;
  const tramo = paso.inicio - (ruta.pasos[previo]?.inicio ?? 0);
  const U = pie.UMBRAL;
  if (tramo > 300 && m <= U.lejos && m > 70 && !avisos.has(k + 'l')) {
    avisos.add(k + 'l'); decir(anuncio(m));
  } else if (m <= U.cerca && m > U.ahora && !avisos.has(k + 'c')) {
    avisos.add(k + 'c'); avisos.add(k + 'l'); decir(anuncio(m));
    if (lado && lado !== 'llegada') pie.vibrar(lado);
  } else if (m <= U.ahora && !avisos.has(k + 'a') && !llega) {
    avisos.add(k + 'a'); avisos.add(k + 'c'); avisos.add(k + 'l');
    decir(voz.mensaje('ahora', { texto: paso.texto, paso }));
    if (lado) pie.vibrar(lado, 2);
  }
}

function ponerWaypoints() {
  if (!aPie) { wps = []; return; }
  wps = pie.waypoints(ruta);
  ponerDatos(map, 'waypoints', pie.geojsonWaypoints(wps, -1));
}
let wpActivo = null;
function pintarWaypoint(pr) {
  if (!wps.length) ponerWaypoints();
  const w = wps.find((x) => x.indice === pr.indicePaso) || wps[wps.length - 1];
  if (!w) return;
  const desde = pos || ruta.coords[0];
  const az = pie.azimut(desde, w.coords);
  $('mn-wp').innerHTML = `<b>${w.nombre}</b><span>/${wps.length}</span> <b>${az.grados}</b> <span>${az.cardinal}</span> <span>· ${Math.round(pie.distancia(desde, w.coords))} M DIRECTO</span>`;
  if (wpActivo !== w.indice) { wpActivo = w.indice; ponerDatos(map, 'waypoints', pie.geojsonWaypoints(wps, w.indice)); }
  ponerDatos(map, 'linea-wp', pie.lineaWp(pos, w));
}

async function recalcular() {
  ultimoRecalculo = Date.now(); desvios = 0;
  if (aPie) pie.vibrar('desvio');
  try {
    ruta = await calcularRuta(pos, destino.coords, rumboActual, A.perfil);
    avisos = new Set(); wpActivo = null; ponerWaypoints();
    ponerDatos(map, 'ruta', { type: 'Feature', geometry: { type: 'LineString', coordinates: ruta.coords } });
    pitido(1, 520); decir(voz.mensaje('recalculo'));
  } catch { /* se reintenta en el siguiente desvío */ }
}

// ───────────────── Radares
function vigilarRadares() {
  const r = pos && radares.vigilar(pos, rumboActual, vel);
  const kmh = vel * 3.6;
  if (!r) {
    $('hud-vel').classList.remove('exceso'); // pasado el radar, la velocidad deja de estar en rojo
    if (radarVisible && Date.now() - radarVisible > 4000) { $('radar').classList.add('oculto'); radarVisible = null; }
    return;
  }
  radarVisible = Date.now();
  const caja = $('radar');
  caja.classList.remove('oculto');
  caja.classList.toggle('solo', !ruta);
  $('rd-limite').textContent = r.radar.max || '?';
  $('rd-dist').textContent = formatoDistancia(r.d);
  $('rd-barra').style.width = Math.min(100, (r.d / 1000) * 100) + '%';
  const exceso = r.radar.max && kmh > r.radar.max + 3;
  caja.classList.toggle('exceso', !!exceso);
  $('hud-vel').classList.toggle('exceso', !!exceso);
  if (r.nuevo) {
    pitido(2, exceso ? 1200 : 880);
    decir(voz.mensaje('radar', { distancia: hablarDistancia(r.d), metros: r.d, limite: r.radar.max }), true);
    if (!simulador) registro.anotarRadar(r.radar, kmh);
  } else if (exceso && r.d < 300 && !caja.dataset.repetido) {
    caja.dataset.repetido = '1'; pitido(3, 1200); decir(voz.mensaje('exceso'), true);
  }
  if (r.d > 300) delete caja.dataset.repetido;
}

// ───────────────── Búsqueda
let tBusqueda;
$('buscar').addEventListener('input', (e) => { clearTimeout(tBusqueda); tBusqueda = setTimeout(() => buscar(e.target.value), 350); });
$('buscar').addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(tBusqueda); buscar(e.target.value, true); } });
async function buscar(q, inmediato) {
  q = q.trim();
  const ul = $('resultados'); ul.innerHTML = '';
  if (q.length < 3) return;
  const c = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (c) { const l = [{ nombre: `${c[1]}, ${c[2]}`, detalle: 'Coordenadas', coords: [+c[2], +c[1]] }]; pintarResultados(l); return l; }
  const centro = pos || map.getCenter().toArray();
  try {
    const r = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=7&lat=${centro[1].toFixed(3)}&lon=${centro[0].toFixed(3)}`);
    const j = await r.json();
    const vistos = new Set();
    const lista = j.features.filter((f) => {
      const c = f.geometry.coordinates, k = `${f.properties.name}|${c[0].toFixed(2)}|${c[1].toFixed(2)}`;
      if (vistos.has(k)) return false; vistos.add(k); return true;
    }).map((f) => {
      const p = f.properties;
      const linea1 = p.name || [p.street, p.housenumber].filter(Boolean).join(' ');
      const linea2 = [p.name && p.street ? [p.street, p.housenumber].filter(Boolean).join(' ') : null, p.city || p.town || p.village, p.state].filter(Boolean).join(' · ');
      return { nombre: [linea1, p.city].filter(Boolean).join(', '), titulo: linea1, detalle: linea2, coords: f.geometry.coordinates };
    });
    pintarResultados(lista);
    return lista;
  } catch { aviso('Sin conexión con el buscador'); return []; }
}

// ?destino=… en el enlace: espera al GPS (hasta 15 s) y arranca la ruta al primer resultado.
async function irDesdeEnlace(q) {
  for (let i = 0; i < 30 && !pos; i++) await new Promise((ok) => setTimeout(ok, 500));
  const lista = await buscar(q, true);
  if (lista?.length) irA(lista[0]); else aviso('No encuentro el destino del enlace');
}

// Ubicación que llega de otra app (Compartir en Google Maps, geo:, enlace de Maps…): ruta hasta ella.
async function abrirUbicacion(texto) {
  if (!texto) return;
  cerrarPaneles();
  aviso('Ubicación recibida');
  let a = analizar(texto);
  if (!a.coords && a.corto) {
    const largo = await resolver(a.corto, HttpNativo);
    if (largo) { const b = analizar(largo); a = { ...a, coords: b.coords, busqueda: a.busqueda || b.busqueda, nombre: a.nombre || b.nombre }; }
  }
  if (a.coords) {
    for (let i = 0; i < 30 && !pos; i++) await new Promise((ok) => setTimeout(ok, 500));
    return irA({ nombre: a.nombre || 'Punto compartido', titulo: a.nombre, coords: a.coords });
  }
  if (a.busqueda || a.nombre) return irDesdeEnlace(a.busqueda || a.nombre);
  aviso('No entiendo esa ubicación');
}
function pintarResultados(lista, ul = $('resultados')) {
  ul.innerHTML = '';
  for (const l of lista) {
    const li = document.createElement('li');
    const d = pos ? formatoDistancia(distancia(pos, l.coords)) : '';
    li.innerHTML = `<span class="etq">${d}</span><b></b><span></span>`;
    li.querySelector('b').textContent = l.titulo || l.nombre;
    li.querySelector('span:last-child').textContent = l.detalle || '';
    li.onclick = () => irA(l);
    ul.appendChild(li);
  }
}

// ───────────────── Paneles y botones
function abrirPanel(id) { cerrarPaneles(); $(id).classList.remove('oculto'); }
function cerrarPaneles() { document.querySelectorAll('.panel').forEach((p) => p.classList.add('oculto')); }
document.querySelectorAll('[data-cerrar]').forEach((b) => (b.onclick = cerrarPaneles));
$('b-destino').onclick = () => { abrirPanel('p-destino'); pintarResultados(A.recientes, $('recientes')); setTimeout(() => $('buscar').focus(), 50); };
$('b-noche').onclick = () => { A.modo = modoActual === 'nocturno' ? 'tactico' : 'nocturno'; guardarAjustes(A); modoAutomatico(); pintarAjustes(); };
$('b-sigilo').onclick = () => { document.body.classList.add('sigilo'); $('sigilo').classList.remove('oculto'); };
$('sigilo').addEventListener('dblclick', salirSigilo);
let toqueSigilo = 0;
$('sigilo').addEventListener('touchend', (e) => { const t = Date.now(); if (t - toqueSigilo < 350) { e.preventDefault(); salirSigilo(); } toqueSigilo = t; });
function salirSigilo() { document.body.classList.remove('sigilo'); $('sigilo').classList.add('oculto'); }
$('b-centrar').onclick = recentrar;
$('st-gps').onclick = recentrar;
// Brújula: alterna rumbo arriba / norte arriba (y deshace el giro a mano).
$('b-norte').onclick = () => {
  orientacion = orientacion === 'rumbo' ? 'norte' : 'rumbo';
  A.orientacion = orientacion; guardarAjustes(A); pintarNorte();
  if (orientacion === 'norte') map.easeTo({ bearing: 0, duration: 400 });
  else if (rumboActual != null) map.easeTo({ bearing: rumboActual, duration: 400 });
  if (pos) recentrar();
};
pintarNorte();
$('b-fin').onclick = () => terminarRuta(false);
$('b-viajes').onclick = () => { abrirPanel('p-viajes'); pintarViajes(); };
$('aj-vib-izq').onclick = () => pie.vibrar('izq', 2);
$('aj-vib-dcha').onclick = () => pie.vibrar('dcha', 2);
// ───────────────── A pie: coordenadas, cronómetro, ritmo, base y coche
let formatoCoord = A.formatoCoord === 'utm' ? 'utm' : 'mgrs';
function pintarDatosPie() {
  if (!aPie) return;
  if (pos) {
    $('pd-coord').textContent = formatoCoord === 'utm' ? textoUtm(pos[1], pos[0]) : mgrs(pos[1], pos[0]);
    $('pd-grados').textContent = textoGrados(pos[1], pos[0]) + (precision ? `  ±${Math.round(precision)} m` : '');
  }
  $('pd-crono').textContent = pie.formatoCrono(pie.crono());
  $('pd-crono-caja').classList.toggle('pausado', pie.cronoPausado());
  $('pd-dist').textContent = formatoDistancia(pie.recorrido());
  $('hud-vel').textContent = pie.formatoRitmo(pie.ritmo());
}
setInterval(pintarDatosPie, 1000);
$('pd-coord').onclick = () => { formatoCoord = formatoCoord === 'mgrs' ? 'utm' : 'mgrs'; A.formatoCoord = formatoCoord; guardarAjustes(A); pintarDatosPie(); };
$('pd-crono-caja').onclick = () => { pie.alternarCrono(); pintarDatosPie(); pintarBase(); };
function pintarBase() {
  const linea = (nombre, x) => {
    if (!x) return `${nombre}: sin marcar.`;
    const d = pos ? ` · a ${formatoDistancia(distancia(pos, x.coords))}, rumbo ${pie.azimut(pos, x.coords).grados}` : '';
    return `${nombre}: ${mgrs(x.coords[1], x.coords[0])} (${new Date(x.fecha).toLocaleString('es-ES', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })})${d}`;
  };
  $('base-info').innerHTML = ''; [linea('BASE', A.base), linea('COCHE', A.coche)].forEach((t) => { const d = document.createElement('div'); d.textContent = t; $('base-info').appendChild(d); });
  $('b-ir-base').disabled = !A.base; $('b-borrar-base').disabled = !A.base; $('b-ir-coche').disabled = !A.coche;
  $('crono-info').textContent = `Crono ${pie.formatoCrono(pie.crono())}${pie.cronoPausado() ? ' (en pausa)' : ''} · andado ${formatoDistancia(pie.recorrido())} · ritmo ${pie.formatoRitmo(pie.ritmo())} min/km`;
  $('b-crono').textContent = pie.cronoPausado() ? 'REANUDAR CRONO' : 'PAUSAR CRONO';
}
$('b-base').onclick = () => { abrirPanel('p-base'); pintarBase(); };
$('b-marcar-base').onclick = () => {
  if (!pos) return aviso('Sin GPS: no puedo marcar la base');
  if (A.base && !confirm('¿Cambiar la base a tu posición actual?')) return;
  A.base = { coords: pos, fecha: Date.now() }; guardarAjustes(A);
  ponerDatos(map, 'puntos-pie', pie.geojsonPuntos(A)); pintarBase(); aviso('Base marcada'); pie.vibrar('llegada');
};
$('b-borrar-base').onclick = () => { if (!confirm('¿Borrar la base?')) return; A.base = null; guardarAjustes(A); ponerDatos(map, 'puntos-pie', pie.geojsonPuntos(A)); pintarBase(); };
$('b-ir-base').onclick = () => A.base && irA({ nombre: 'BASE', titulo: 'BASE', coords: A.base.coords, fijo: true });
$('b-ir-coche').onclick = () => A.coche && irA({ nombre: 'COCHE', titulo: 'COCHE', coords: A.coche.coords, fijo: true });
$('b-crono').onclick = () => { pie.alternarCrono(); pintarBase(); pintarDatosPie(); };
$('b-reiniciar').onclick = () => { if (!confirm('¿Poner a cero el cronómetro y borrar el rastro?')) return; pie.reiniciar(); ponerDatos(map, 'rastro-pie', pie.geojsonRastro()); pintarBase(); pintarDatosPie(); };
$('b-perfil').onclick = () => ponerPerfil(aPie ? 'coche' : 'pie');
document.querySelectorAll('.sel-perfil').forEach((s) => (s.onclick = (e) => { const v = e.target.closest('button')?.dataset.v; if (v && v !== A.perfil) ponerPerfil(v); }));
$('b-vista').onclick = () => { A.vista3d = !A.vista3d; guardarAjustes(A); pie.ponerVista3d(map, aPie && A.vista3d); $('b-vista').textContent = A.vista3d ? '3D' : '2D'; recentrar(); };
// Cono de visión con la brújula y la cámara 3D detrás de ti, aunque no te muevas.
let ultimaVista = 0;
setInterval(() => {
  if (!aPie || !pos) return;
  const r = pie.rumboVista(rumboActual, vel);
  if (r != null) marcador.setRotation(r);
  if (siguiendo && orientacion === 'rumbo' && Date.now() - ultimaVista > 900) { ultimaVista = Date.now(); seguir(); }
}, 250);
$('b-ajustes').onclick = () => { abrirPanel('p-ajustes'); pintarAjustes(); };

function pintarRec() {
  const rec = !!registro.estado();
  $('st-rec').classList.toggle('oculto', !rec);
  $('b-rec').textContent = rec ? 'TERMINAR RECORRIDO' : 'EMPEZAR A REGISTRAR';
}
$('b-rec').onclick = async () => {
  if (registro.estado()) { const v = await registro.terminar(); aviso(v ? 'Recorrido guardado' : 'Recorrido demasiado corto: descartado'); sincronizar(); }
  else { registro.empezar(); aviso('Registrando'); }
  pintarRec(); pintarViajes();
};
$('b-sync').onclick = () => sincronizar(true);

async function pintarViajes() {
  const ul = $('viajes'); ul.innerHTML = '';
  const vs = await registro.listaViajes();
  if (!vs.length) ul.innerHTML = '<li><span>Aún no hay recorridos. Se registran solos al circular a más de 15 km/h.</span></li>';
  for (const v of vs) {
    const li = document.createElement('li');
    const f = new Date(v.inicio);
    li.innerHTML = `<span class="etq ${v.estado}">${v.estado === 'enviado' ? 'EN CORTEX' : 'PENDIENTE'}</span><b></b><span></span>`;
    li.querySelector('b').textContent = `${f.toLocaleDateString('es-ES', { day: '2-digit', month: 'short' })} ${hora(f)} · ${(v.lugares || []).filter(Boolean).join(' → ') || v.destino || 'Recorrido'}`;
    if (v.estado === 'pendiente') {
      const x = document.createElement('button'); x.className = 'borrar'; x.textContent = 'BORRAR'; x.setAttribute('aria-label', 'Borrar recorrido');
      x.onclick = async (ev) => { ev.stopPropagation(); if (!confirm('¿Borrar este recorrido del móvil? No se enviará a Cortex.')) return;
        await registro.borrar(v.id); pintarViajes(); sincronizar(); };
      li.appendChild(x);
    }
    li.querySelector('span:last-child').textContent = `${v.resumen.km.toFixed(1).replace('.', ',')} km · ${v.resumen.minutos} min · media ${v.resumen.vmedia} km/h · ${v.radares.length} radares`;
    ul.appendChild(li);
  }
}

let sincronizando = false;
async function sincronizar(manual = false) {
  if (sincronizando) return; sincronizando = true;
  try {
    actualizarCapas(manual);
    const r = await registro.sincronizar(A.pc);
    $('st-cortex').textContent = r.pendientes ? `CORTEX ${r.pendientes}↑` : A.pc ? 'CORTEX ✓' : 'CORTEX —';
    $('st-cortex').className = 'st ' + (!r.pendientes && A.pc && !r.error ? 'ok' : '');
    if (manual) $('sync-msg').textContent = r.error ? `No se pudo enviar: ${r.error}` : `Enviados ${r.enviados}. Pendientes ${r.pendientes}.`;
    if (r.enviados) { aviso(`${r.enviados} recorrido(s) guardado(s) en Cortex`); pintarViajes(); }
  } finally { sincronizando = false; }
}
setInterval(sincronizar, 60000);
addEventListener('online', () => sincronizar());

// ───────────────── Capas de Cortex (se configuran en ONIX)
let ultimasCapas = 0;
async function actualizarCapas(forzar = false) {
  const pc = pcCapas();
  if (!pc || (!forzar && Date.now() - ultimasCapas < 10 * 60000)) return;
  ultimasCapas = Date.now();
  try {
    if (await capas.actualizar(pc)) { capas.aplicar(map, modoActual || 'tactico'); if (forzar && !vistaOnix) aviso('Capas de Cortex actualizadas'); }
    if (vistaOnix) encuadrarCapas();
  } catch (e) { if (forzar) aviso('Capas: ' + e.message); }
  $('aj-capas-info').textContent = capas.resumen();
}
function encuadrarCapas() {
  const b = capas.limites();
  if (b) { siguiendo = false; map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 60, maxZoom: 14, duration: 0 }); }
}
// Tocar un punto de una capa de Cortex: su nombre y la opción de ir.
map.on('click', (e) => {
  const tocables = capas.capasTocables().filter((id) => map.getLayer(id));
  if (!tocables.length) return;
  const f = map.queryRenderedFeatures([[e.point.x - 12, e.point.y - 12], [e.point.x + 12, e.point.y + 12]], { layers: tocables })[0];
  if (!f) return;
  const coords = f.geometry.coordinates.slice(0, 2), nombre = f.properties.nombre || f.properties.name || 'Punto de Cortex';
  const div = document.createElement('div'); div.className = 'pop-capa';
  div.innerHTML = '<b></b><small></small><button>IR</button>';
  div.querySelector('b').textContent = nombre;
  div.querySelector('small').textContent = f.properties.nota || '';
  const pop = new maplibregl.Popup({ closeButton: true, offset: 12 }).setLngLat(coords).setDOMContent(div).addTo(map);
  div.querySelector('button').onclick = () => { pop.remove(); irA({ nombre, titulo: nombre, coords, fijo: true }); };
});

// Ajustes
function pintarAjustes() {
  infoApp();
  $('aj-pc').value = A.pc; $('aj-voz').checked = A.voz; $('aj-radares').checked = A.radares; $('aj-auto').checked = A.autoRegistro;
  document.querySelectorAll('#aj-modo button').forEach((b) => b.classList.toggle('activo', b.dataset.v === A.modo));
  document.querySelectorAll('#aj-estilo-voz button').forEach((b) => b.classList.toggle('activo', b.dataset.v === A.estiloVoz));
  const sel = $('aj-nombre-voz'), nombres = voz.listaVoces();
  sel.innerHTML = '<option value="">Automática</option>';
  for (const n of nombres) { const o = document.createElement('option'); o.value = n; o.textContent = n; sel.appendChild(o); }
  sel.value = nombres.includes(A.nombreVoz) ? A.nombreVoz : '';
  document.querySelectorAll('#aj-brillo button').forEach((b) => b.classList.toggle('activo', +b.dataset.v === (A.brillo || 1)));
  $('aj-capas-info').textContent = capas.resumen();
  $('aj-radares-info').textContent = `${radares.lista.length.toLocaleString('es-ES')} radares fijos · actualizados ${radares.fecha ? new Date(radares.fecha).toLocaleDateString('es-ES') : '—'}`;
}
$('aj-pc').onchange = (e) => { A.pc = e.target.value.trim(); guardarAjustes(A); };
$('aj-voz').onchange = (e) => { A.voz = e.target.checked; guardarAjustes(A); voz.configurar({ activa: A.voz }); if (A.voz) decir(voz.mensaje('activada')); };
$('aj-estilo-voz').onclick = (e) => { const v = e.target.dataset.v; if (!v) return; A.estiloVoz = v; guardarAjustes(A); voz.configurar({ estilo: v }); pintarAjustes(); decir(voz.mensaje('activada'), true); };
$('aj-nombre-voz').onchange = (e) => { A.nombreVoz = e.target.value; guardarAjustes(A); voz.configurar({ nombre: A.nombreVoz }); decir(voz.mensaje('activada'), true); };
$('aj-probar-voz').onclick = () => decir(voz.mensaje('radar', { distancia: hablarDistancia(400), metros: 400, limite: 80 }), true);
$('aj-radares').onchange = (e) => { A.radares = e.target.checked; guardarAjustes(A); };
$('aj-auto').onchange = (e) => { A.autoRegistro = e.target.checked; guardarAjustes(A); };
$('aj-modo').onclick = (e) => { const v = e.target.dataset.v; if (!v) return; A.modo = v; guardarAjustes(A); modoAutomatico(); pintarAjustes(); };
$('aj-brillo').onclick = (e) => { const v = +e.target.dataset.v; if (!v) return; A.brillo = v; guardarAjustes(A); $('velo').style.opacity = String(1 - v); pintarAjustes(); };
$('aj-probar').onclick = async () => {
  const m = $('aj-pc-msg'); m.textContent = 'Probando…';
  try {
    const r = await fetch(A.pc.replace(/\/$/, '') + '/api/estado'); const j = await r.json();
    m.textContent = j.ok ? `Conectado con ${j.nombre} en el PC. Recorridos en «${j.carpeta}».` : 'Respuesta extraña del PC';
    sincronizar(true);
  } catch { m.textContent = 'No llega al PC. ¿Está encendido, con el servidor de ATLAS y Tailscale activos?'; }
};
$('aj-capas').onclick = () => { $('aj-capas-info').textContent = 'Pidiendo capas al PC…'; actualizarCapas(true); };
$('aj-actualizar').onclick = async () => {
  $('aj-radares-info').textContent = 'Descargando radares…';
  try { await radares.actualizarSiToca(true); ponerDatos(map, 'radares', radares.geojson()); pintarAjustes(); aviso('Radares actualizados'); }
  catch (e) { $('aj-radares-info').textContent = e.message; }
};
// ───────────────── Actualizar la app (botón en Ajustes y aviso al arrancar)
async function infoApp() {
  const yo = await actualizacion.instalada();
  $('aj-app-info').textContent = yo ? `Instalada: v${yo.nombre}` : 'Versión web: se actualiza sola al recargar.';
}
$('aj-app').onclick = async () => {
  const b = $('aj-app'), info = $('aj-app-info');
  if (!nativa) { info.textContent = 'Recargando…'; try { (await navigator.serviceWorker?.getRegistration())?.update(); } catch {} return location.reload(); }
  b.disabled = true; info.textContent = 'Buscando versión nueva…';
  try {
    const c = await actualizacion.comprobar();
    if (!c.ultima) { info.textContent = 'No se pudo consultar (¿sin conexión?)'; return; }
    if (!c.nueva) { info.textContent = `Ya tienes la última: v${c.instalada?.nombre || c.ultima.nombre}`; return; }
    info.textContent = `Descargando v${c.ultima.nombre}…`;
    await actualizacion.instalar(c.ultima, (p) => { if (p >= 0) info.textContent = `Descargando v${c.ultima.nombre}… ${p}%`; });
    info.textContent = `Pulsa «Actualizar» en el aviso de Android para instalar v${c.ultima.nombre}`;
  } catch (e) {
    info.textContent = e?.message || 'No se pudo actualizar';
  } finally { b.disabled = false; }
};
// Al arrancar (como mucho cada 6 h): si hay versión nueva, se avisa.
if (nativa && Date.now() - (A.ultimaComprobacion || 0) > 6 * 3600e3) {
  setTimeout(async () => {
    try {
      const c = await actualizacion.comprobar();
      A.ultimaComprobacion = Date.now(); guardarAjustes(A);
      if (c.nueva) aviso(`Hay una versión nueva de ATLAS (v${c.ultima.nombre}): Ajustes › ACTUALIZAR ATLAS`);
    } catch {}
  }, 8000);
}

$('aj-simular').onclick = () => { cerrarPaneles(); simulador ? pararSimulador() : simular(); };

// ───────────────── Simulador (pruebas en casa)
function simular(acelerar = 1) {
  if (!ruta) return aviso('Elige primero un destino');
  let d = 0, t = Date.now(); const kmh = aPie ? 5 + Math.random() : 70 + Math.random() * 40;
  aviso(`Simulando a ${Math.round(kmh)} km/h`);
  simulador = setInterval(() => {
    d += (kmh / 3.6) * acelerar; t += 1000 * acelerar;
    const c = ruta.coords, a = ruta.acum;
    let i = a.findIndex((x) => x > d); if (i < 1) { pararSimulador(); return; }
    const f = (d - a[i - 1]) / (a[i] - a[i - 1]);
    const p = [c[i - 1][0] + (c[i][0] - c[i - 1][0]) * f, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * f];
    nuevaPosicion(p, kmh / 3.6, rumbo(c[i - 1], c[i]), 5, t);
  }, 1000);
}
function pararSimulador() { clearInterval(simulador); simulador = null; aviso('Simulación detenida'); }

// ───────────────── Avisos en pantalla
let tAviso;
function aviso(t) { const el = $('toast'); el.textContent = t; el.classList.remove('oculto'); clearTimeout(tAviso); tAviso = setTimeout(() => el.classList.add('oculto'), 3200); }

// Reloj
setInterval(() => ($('st-hora').textContent = hora(new Date())), 1000);
$('st-hora').textContent = hora(new Date());

// ───────────────── Arranque
ponerPerfil(aPie ? 'pie' : 'coche', false);

(async () => {
  try {
    const r = await radares.cargar();
    const poner = () => ponerDatos(map, 'radares', radares.geojson());
    map.isStyleLoaded() ? poner() : map.once('load', poner);
    radares.actualizarSiToca().then((x) => x && ponerDatos(map, 'radares', radares.geojson())).catch(() => {});
    console.log('ATLAS · radares', r.total);
  } catch (e) { console.warn('Radares no disponibles', e); }
  if (await capas.cargarGuardadas()) { const poner = () => capas.aplicar(map, modoActual || 'tactico'); map.isStyleLoaded() ? poner() : map.once('load', poner); }
  if (vistaOnix || (!A.pc && servidaPorPC)) map.isStyleLoaded() ? actualizarCapas(true) : map.once('load', () => actualizarCapas(true));
  mantenerEncendida(); // al abrirse sola (rutina del Bluetooth) nadie toca la pantalla
  await registro.recuperar(); pintarRec();
  sincronizar();
  arrancarGPS();
  if (!nativa && 'serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (params.get('destino')) irDesdeEnlace(params.get('destino'));
  // Compartido desde otra app: en Android con el plugin Enlace; en la web instalada, por share_target.
  const compartido = [params.get('title'), params.get('text'), params.get('url')].filter(Boolean).join('\n');
  if (compartido) abrirUbicacion(compartido);
  if (Enlace) {
    Enlace.addListener('enlace', (e) => abrirUbicacion(e.texto)).catch(() => {});
    Enlace.pendiente().then((r) => r?.texto && abrirUbicacion(r.texto)).catch(() => {});
  }
})();

window.atlas = { map, irA, simular, estado: () => ({ pos, vel, rumboActual, ruta, destino }) }; // para depurar
