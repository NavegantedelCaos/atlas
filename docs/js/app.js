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
import * as cortex from './capas.js'; // capas de Cortex, configuradas en ONIX
import * as asistente from './asistente.js';
import * as capas from './capas/indice.js';
import './capas/meteo.js'; // registra lluvia, viento y avisos AEMET
import './capas/situacion.js'; // incendios y terremotos
import './capas/trafico.js'; // incidencias y cámaras de la DGT
import './capas/fondo.js'; // fondos de satélite
import { avisosEn } from './capas/meteo.js';

const $ = (id) => document.getElementById(id);
const A = ajustes();
registro.ponerUsuario(A.usuario);
const params = new URLSearchParams(location.search);
// La dirección del PC puede venir en el enlace (?pc=…) para configurarlo en un toque.
if (params.get('pc')) { A.pc = params.get('pc'); guardarAjustes(A); }
// Abierta desde el propio servidor del PC (vista previa de ONIX o navegador del PC): las capas se piden ahí mismo.
const servidaPorPC = !nativa && /^https?:$/.test(location.protocol) && !/github\.io$/.test(location.hostname);
const pcCapas = () => A.pc || (servidaPorPC ? location.origin : '');
const vistaOnix = params.get('onix') === '1';

// Bases guardadas (varias, con nombre). La «base» única de la v0.9 pasa a ser la primera.
if (!Array.isArray(A.bases)) A.bases = [];
if (A.base) { A.bases.unshift({ id: 'b' + (A.base.fecha || Date.now()), nombre: 'BASE', coords: A.base.coords, fecha: A.base.fecha || Date.now() }); delete A.base; }
if (!Array.isArray(A.trayecto)) A.trayecto = [];
guardarAjustes(A);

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
map.on('style.load', () => { capasPropias(map, modoActual || 'tactico'); pie.capas(map, modoActual || 'tactico'); cortex.aplicar(map, modoActual || 'tactico'); });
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
voz.configurar({ activa: A.voz, estilo: A.estiloVoz, nombre: A.nombreVoz, vozAlertas: A.vozAlertas || '', alertas: A.alertasMeteo !== false });
// Voz del asistente elegida por Oscar en ElevenLabs (se usa si no se ha elegido otra en Ajustes).
if (!A.vozEleven) { A.vozEleven = 'D7I2HwFziMijSEmGmxxN'; A.nombreVozEleven = 'Voz del asistente (elegida)'; guardarAjustes(A); }
const ponerEleven = () => voz.eleven.configurar({ clave: A.claveEleven, vozId: A.vozEleven, modelo: A.modeloEleven, velocidad: +A.velEleven || 0.9 });
ponerEleven();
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

  enviarPosicion(t);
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
// Pide la ruta hasta el destino pasando por las paradas que aún no se han alcanzado (trayecto por bases).
async function pedirRuta(origen, lugar, rumboSalida) {
  const pendientes = (lugar.paradas || []).filter((p) => !p.hecha);
  const r = await calcularRuta(origen, [...pendientes.map((p) => p.coords), lugar.coords], rumboSalida, A.perfil);
  for (const p of r.pasos) if (p.parada != null) { p.paradaRef = pendientes[p.parada]; p.texto = `Llegas a ${pendientes[p.parada].nombre}`; }
  return r;
}
function pintarDestino(lugar) {
  const pts = [...(lugar.paradas || []).filter((p) => !p.hecha), lugar].map((x) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: x.coords } }));
  ponerDatos(map, 'destino', { type: 'FeatureCollection', features: pts });
}
async function irA(lugar, cambioPerfil = false) {
  cerrarPaneles();
  const origen = pos || map.getCenter().toArray();
  if (!pos) aviso('Sin GPS: la ruta sale del centro del mapa');
  try {
    ruta = await pedirRuta(origen, lugar, vel > 3 ? rumboActual : null);
  } catch (e) { return aviso(e.message); }
  destino = lugar; avisos = new Set(); desvios = 0; ultimoPr = null;
  ponerWaypoints();
  ponerDatos(map, 'ruta', { type: 'Feature', geometry: { type: 'LineString', coordinates: ruta.coords } });
  pintarDestino(lugar);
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
  if (pr.restante < (aPie ? 12 : 30) || (paso.maneuver.type === 'arrive' && paso.parada == null && m < (aPie ? 10 : 25))) return terminarRuta(true);
  // Parada intermedia de un trayecto por bases: se da por hecha y se sigue hacia la siguiente.
  if (paso.parada != null && paso.paradaRef && !paso.paradaRef.hecha && m < (aPie ? 12 : 30)) {
    paso.paradaRef.hecha = true; pintarDestino(destino);
    aviso(`${paso.paradaRef.nombre} alcanzada`); decir(`${paso.paradaRef.nombre} alcanzada.`, true);
    if (aPie) pie.vibrar('llegada'); else pitido(2, 660);
  }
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
    ruta = await pedirRuta(pos, destino, rumboActual);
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
  // Primero tus bases cuyo nombre coincide (sin tildes ni mayúsculas).
  const norm = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const mias = q ? A.bases.filter((b) => norm(b.nombre).includes(norm(q))).map(lugarBase) : [];
  pintarResultados(mias);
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
    pintarResultados([...mias, ...lista]);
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
    if (!l.fijo) li.prepend(boton('★', () => guardarBase(l.coords, l.titulo || l.nombre.split(',')[0]), 'mas'));
    li.onclick = () => irA(l);
    ul.appendChild(li);
  }
}

// ───────────────── Paneles y botones
function abrirPanel(id) { cerrarPaneles(); $(id).classList.remove('oculto'); }
function cerrarPaneles() { document.querySelectorAll('.panel').forEach((p) => p.classList.add('oculto')); }
document.querySelectorAll('[data-cerrar]').forEach((b) => (b.onclick = cerrarPaneles));
$('b-destino').onclick = () => { abrirPanel('p-destino'); pintarResultados(A.recientes, $('recientes')); pintarListaBases(); pintarTrayecto(); };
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
// ───────────────── Bases (varias, con nombre) y trayectos por bases
const fechaCorta = (t) => new Date(t).toLocaleString('es-ES', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const lugarBase = (b) => ({ nombre: b.nombre, titulo: b.nombre, detalle: 'Base', coords: b.coords, fijo: true });
function refrescarBases() { guardarAjustes(A); ponerDatos(map, 'puntos-pie', pie.geojsonPuntos(A)); pintarBase(); pintarListaBases(); pintarTrayecto(); }
function guardarBase(coords, sugerido) {
  const nombre = (prompt('Nombre de la base:', sugerido || `BASE ${A.bases.length + 1}`) || '').trim();
  if (!nombre) return null;
  const b = { id: 'b' + Date.now().toString(36), nombre: nombre.slice(0, 40), coords: [+coords[0].toFixed(6), +coords[1].toFixed(6)], fecha: Date.now() };
  A.bases.push(b); refrescarBases(); aviso(`Base «${b.nombre}» guardada`); if (aPie) pie.vibrar('llegada');
  return b;
}
function detalleBase(b) {
  const d = pos ? ` · ${formatoDistancia(distancia(pos, b.coords))} · ${pie.azimut(pos, b.coords).grados}` : '';
  return `${mgrs(b.coords[1], b.coords[0])}${d}`;
}
function boton(texto, fn, clase) { const x = document.createElement('button'); x.textContent = texto; if (clase) x.className = clase; x.onclick = (e) => { e.stopPropagation(); fn(); }; return x; }
// Lista en el panel BASES: ir, añadir al trayecto, renombrar y borrar.
function pintarBase() {
  const ul = $('bases-gestion'); ul.innerHTML = '';
  if (!A.bases.length) ul.innerHTML = '<li><span>Aún no hay bases.</span></li>';
  for (const b of A.bases) {
    const li = document.createElement('li');
    li.innerHTML = '<b></b><span></span>';
    li.querySelector('b').textContent = b.nombre;
    li.querySelector('span').textContent = detalleBase(b) + ` · ${fechaCorta(b.fecha)}`;
    const acc = document.createElement('div'); acc.className = 'acciones';
    acc.append(
      boton('IR', () => irA(lugarBase(b))),
      boton('+ TRAYECTO', () => { A.trayecto.push(b.id); refrescarBases(); aviso(`«${b.nombre}» añadida al trayecto (${A.trayecto.length})`); }),
      boton('RENOMBRAR', () => { const n = (prompt('Nuevo nombre:', b.nombre) || '').trim(); if (n) { b.nombre = n.slice(0, 40); refrescarBases(); } }),
      boton('BORRAR', () => { if (!confirm(`¿Borrar la base «${b.nombre}»?`)) return; A.bases = A.bases.filter((x) => x !== b); A.trayecto = A.trayecto.filter((id) => id !== b.id); refrescarBases(); }),
    );
    li.appendChild(acc);
    li.onclick = () => irA(lugarBase(b));
    ul.appendChild(li);
  }
  $('coche-info').textContent = A.coche ? `${detalleBase(A.coche)} · aparcado ${fechaCorta(A.coche.fecha)}` : 'Se apunta solo al pasar de COCHE a A PIE.';
  $('b-ir-coche').disabled = !A.coche;
  $('crono-info').textContent = `Crono ${pie.formatoCrono(pie.crono())}${pie.cronoPausado() ? ' (en pausa)' : ''} · andado ${formatoDistancia(pie.recorrido())} · ritmo ${pie.formatoRitmo(pie.ritmo())} min/km`;
  $('b-crono').textContent = pie.cronoPausado() ? 'REANUDAR CRONO' : 'PAUSAR CRONO';
}
// Lista en el panel DESTINO: tocar = ir; + = añadir como parada del trayecto.
function pintarListaBases() {
  const ul = $('lista-bases'); ul.innerHTML = '';
  if (!A.bases.length) ul.innerHTML = '<li><span>Sin bases. Márcalas con el botón de la bandera.</span></li>';
  for (const b of A.bases) {
    const li = document.createElement('li');
    li.innerHTML = '<b></b><span></span>';
    li.querySelector('b').textContent = b.nombre;
    li.querySelector('span').textContent = detalleBase(b);
    const veces = A.trayecto.filter((id) => id === b.id).length;
    li.prepend(boton('+', () => { A.trayecto.push(b.id); refrescarBases(); }, 'mas' + (veces ? ' en' : '')));
    li.onclick = () => irA(lugarBase(b));
    ul.appendChild(li);
  }
}
function basesTrayecto() { return A.trayecto.map((id) => A.bases.find((b) => b.id === id)).filter(Boolean); }
function pintarTrayecto() {
  const lista = basesTrayecto();
  $('trayecto-vacio').classList.toggle('oculto', !!lista.length);
  $('trayecto-botones').classList.toggle('oculto', !lista.length);
  const ol = $('trayecto'); ol.innerHTML = '';
  lista.forEach((b, i) => {
    const li = document.createElement('li');
    li.innerHTML = '<span></span>'; li.querySelector('span').textContent = b.nombre;
    if (i > 0) li.append(boton('▲', () => { [A.trayecto[i - 1], A.trayecto[i]] = [A.trayecto[i], A.trayecto[i - 1]]; refrescarBases(); }));
    li.append(boton('✕', () => { A.trayecto.splice(i, 1); refrescarBases(); }));
    ol.appendChild(li);
  });
}
$('b-iniciar-tr').onclick = () => {
  const lista = basesTrayecto();
  if (!lista.length) return;
  const ultima = lista[lista.length - 1];
  irA({ ...lugarBase(ultima), nombre: lista.map((b) => b.nombre).join(' → '), titulo: ultima.nombre,
    paradas: lista.slice(0, -1).map((b) => ({ nombre: b.nombre, coords: b.coords, hecha: false })) });
};
$('b-limpiar-tr').onclick = () => { A.trayecto = []; refrescarBases(); };
$('b-base').onclick = () => { abrirPanel('p-base'); pintarBase(); };
$('b-marcar-base').onclick = () => { if (!pos) return aviso('Sin GPS: no puedo marcar la base'); guardarBase(pos); };
// Mantener pulsado el mapa (o clic derecho en el PC): guardar ese punto como base.
// (Android puede dar las dos señales a la vez: lo que llega justo después de cerrar el diálogo se ignora.)
let tPulsado = null, finPulsado = 0;
function pulsado(ll) {
  clearTimeout(tPulsado);
  if (Date.now() - finPulsado < 1200) return;
  guardarBase([ll.lng, ll.lat]); finPulsado = Date.now();
}
let inicioPulsado = null;
map.on('touchstart', (e) => { clearTimeout(tPulsado); if (e.points.length !== 1) return; const ll = e.lngLat; inicioPulsado = e.point; tPulsado = setTimeout(() => pulsado(ll), 750); });
map.on('touchmove', (e) => { if (!inicioPulsado || e.points.length !== 1 || e.point.dist(inicioPulsado) > 12) clearTimeout(tPulsado); });
['touchend', 'touchcancel'].forEach((ev) => map.on(ev, () => clearTimeout(tPulsado)));
map.on('contextmenu', (e) => pulsado(e.lngLat));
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
  if (registro.estado()) { const v = await registro.terminar(); aviso(v ? 'Recorrido guardado' : 'Recorrido de menos de 300 m: no se guarda'); sincronizar(); }
  else { registro.empezar(); aviso('Registrando'); }
  pintarRec(); pintarViajes();
};
$('b-sync').onclick = () => sincronizar(true);
$('b-crear-ruta').onclick = () => { $('b-destino').click(); $('trayecto-caja').scrollIntoView({ block: 'start' }); };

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
    // (con el botón BORRAR añadido, el span ya no es el último hijo: se busca por posición)
    li.querySelector('b + span').textContent = `${v.usuario || A.usuario || '¿?'} · ${v.resumen.km.toFixed(1).replace('.', ',')} km · ${v.resumen.minutos} min · media ${v.resumen.vmedia} km/h · ${v.radares.length} radares`;
    ul.appendChild(li);
  }
}

let sincronizando = false;
async function sincronizar(manual = false) {
  if (sincronizando) return; sincronizando = true;
  try {
    actualizarCapas(manual);
    const r = await registro.sincronizar(A.pc);
    $('st-cortex').textContent = r.error === 'sin usuario' ? 'CORTEX ¿QUIÉN?' : r.pendientes ? `CORTEX ${r.pendientes}↑` : A.pc ? 'CORTEX ✓' : 'CORTEX —';
    $('st-cortex').className = 'st ' + (!r.pendientes && A.pc && !r.error ? 'ok' : '');
    if (manual) $('sync-msg').textContent = r.error === 'sin PC configurado' ? 'Para enviar a Cortex, pon la dirección de tu PC en Ajustes (y deja el PC encendido con el servidor de ATLAS).'
      : r.error === 'sin usuario' ? 'Pon tu usuario en Ajustes (por ejemplo CRV003). Los recorridos se guardan en el móvil y se envían en cuanto lo pongas.'
      : r.error ? `No se pudo enviar: ${r.error}` : `Enviados ${r.enviados}. Pendientes ${r.pendientes}.`;
    if (r.enviados) { aviso(`${r.enviados} recorrido(s) guardado(s) en Cortex`); pintarViajes(); }
  } finally { sincronizando = false; }
}
setInterval(sincronizar, 60000);
addEventListener('online', () => sincronizar());

// ───────────────── Posición en vivo para ONIX (el PC ve dónde está el móvil)
// El móvil manda su última posición al servidor del PC cada 5 s; la ruta, solo cuando cambia.
let ultimoEnvio = 0, enviando = false, rutaEnviada = null;
async function enviarPosicion(t) {
  const pc = A.pc;
  if (!pc || simulador || vistaOnix || enviando || t - ultimoEnvio < 5000 || !pos) return;
  ultimoEnvio = t; enviando = true;
  const cuerpo = { usuario: A.usuario || '', lat: +pos[1].toFixed(6), lon: +pos[0].toFixed(6), kmh: Math.round(vel * 3.6),
    rumbo: rumboActual == null ? null : Math.round(rumboActual), precision: Math.round(precision || 0), t, aPie,
    destino: destino ? { nombre: destino.nombre || destino.titulo || '', coords: destino.coords } : null };
  const idRuta = ruta ? ruta.coords.length + ':' + ruta.coords[0] + ':' + ruta.coords[ruta.coords.length - 1] : null;
  if (idRuta !== rutaEnviada) cuerpo.ruta = ruta ? aligerar(ruta.coords, 400) : null;
  try {
    const r = await fetch(pc.replace(/\/$/, '') + '/api/posicion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
    if (r.ok && 'ruta' in cuerpo) rutaEnviada = idRuta;
  } catch {} finally { enviando = false; }
}
function aligerar(c, max) {
  if (c.length <= max) return c;
  const paso = c.length / max, r = [];
  for (let i = 0; i < max; i++) r.push(c[Math.floor(i * paso)]);
  r.push(c[c.length - 1]);
  return r;
}

// En la vista previa de ONIX se sigue al móvil: el PC pregunta al servidor cada 3 s por su última posición.
let rutaMovil = null;
async function seguirMovil() {
  try {
    const r = await fetch(location.origin + '/api/posicion', { cache: 'no-store' });
    const j = await r.json();
    const m = (j.posiciones || []).sort((a, b) => b.t - a.t)[0];
    if (!m) { $('st-gps').textContent = 'MÓVIL SIN DATOS'; $('st-gps').className = 'st apagado'; return; }
    const seg = Math.max(0, Math.round((Date.now() - m.recibido) / 1000));
    const viejo = seg > 60;
    $('st-gps').textContent = `MÓVIL${m.usuario ? ' ' + m.usuario : ''} · ${seg < 60 ? 'HACE ' + seg + ' S' : 'HACE ' + Math.round(seg / 60) + ' MIN'}`;
    $('st-gps').className = 'st ' + (viejo ? 'apagado' : 'ok');
    const primera = !pos;
    pos = [m.lon, m.lat]; vel = (m.kmh || 0) / 3.6; precision = m.precision; rumboActual = m.rumbo;
    marcador.setLngLat(pos); if (!marcador._map) marcador.addTo(map);
    if (rumboActual != null) marcador.setRotation(rumboActual);
    elYo.style.opacity = viejo ? '0.45' : '1';
    $('hud-vel').textContent = m.kmh || 0;
    $('hud-rumbo').textContent = m.rumbo == null ? '---' : String(m.rumbo).padStart(3, '0') + '°';
    ponerDatos(map, 'destino', m.destino?.coords ? { type: 'Feature', geometry: { type: 'Point', coordinates: m.destino.coords } } : { type: 'FeatureCollection', features: [] });
    const idRuta = m.ruta ? m.ruta.length + ':' + m.ruta[0] : null;
    if (idRuta !== rutaMovil) { rutaMovil = idRuta; ponerDatos(map, 'ruta', m.ruta ? { type: 'Feature', geometry: { type: 'LineString', coordinates: m.ruta } } : { type: 'FeatureCollection', features: [] }); }
    if (primera) { siguiendo = true; map.jumpTo({ center: pos, zoom: 14 }); }
    else if (siguiendo) map.easeTo({ center: pos, duration: 800 });
  } catch { $('st-gps').textContent = 'SIN SERVIDOR'; $('st-gps').className = 'st apagado'; }
}

// ───────────────── Capas de Cortex (se configuran en ONIX)
let ultimasCapas = 0;
async function actualizarCapas(forzar = false) {
  const pc = pcCapas();
  if (!pc || (!forzar && Date.now() - ultimasCapas < 10 * 60000)) return;
  ultimasCapas = Date.now();
  try {
    if (await cortex.actualizar(pc)) { cortex.aplicar(map, modoActual || 'tactico'); if (forzar && !vistaOnix) aviso('Capas de Cortex actualizadas'); }
    if (vistaOnix && !pos) encuadrarCapas();
  } catch (e) { if (forzar) aviso('Capas: ' + e.message); }
  $('aj-capas-info').textContent = cortex.resumen();
}
function encuadrarCapas() {
  const b = cortex.limites();
  if (b) { siguiendo = false; map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 60, maxZoom: 14, duration: 0 }); }
}
// Tocar un punto de una capa de Cortex: su nombre y la opción de ir.
map.on('click', (e) => {
  const tocables = cortex.capasTocables().filter((id) => map.getLayer(id));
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
  $('aj-gemini').value = A.claveGemini || '';
  pintarAlertas();
  pintarEleven();
  document.querySelectorAll('#aj-combustible button').forEach((b) => b.classList.toggle('activo', b.dataset.v === (A.combustible || 'gasoleoA')));
  infoApp();
  $('aj-pc').value = A.pc; $('aj-usuario').value = A.usuario || ''; $('aj-voz').checked = A.voz; $('aj-radares').checked = A.radares; $('aj-auto').checked = A.autoRegistro;
  document.querySelectorAll('#aj-modo button').forEach((b) => b.classList.toggle('activo', b.dataset.v === A.modo));
  document.querySelectorAll('#aj-estilo-voz button').forEach((b) => b.classList.toggle('activo', b.dataset.v === A.estiloVoz));
  const sel = $('aj-nombre-voz'), nombres = voz.listaVoces();
  sel.innerHTML = '<option value="">Automática</option>';
  for (const n of nombres) { const o = document.createElement('option'); o.value = n; o.textContent = n; sel.appendChild(o); }
  sel.value = nombres.includes(A.nombreVoz) ? A.nombreVoz : '';
  document.querySelectorAll('#aj-brillo button').forEach((b) => b.classList.toggle('activo', +b.dataset.v === (A.brillo || 1)));
  $('aj-capas-info').textContent = cortex.resumen();
  $('aj-radares-info').textContent = `${radares.lista.length.toLocaleString('es-ES')} radares fijos · actualizados ${radares.fecha ? new Date(radares.fecha).toLocaleDateString('es-ES') : '—'}`;
}
$('aj-pc').onchange = (e) => { A.pc = e.target.value.trim(); guardarAjustes(A); };
// Usuario: el código de quien conduce. Va en cada recorrido; el PC solo acepta usuarios dados de alta.
$('aj-usuario').onchange = (e) => {
  A.usuario = registro.codigoUsuario(e.target.value); e.target.value = A.usuario; guardarAjustes(A);
  registro.ponerUsuario(A.usuario); comprobarUsuario(); sincronizar(true);
};
async function comprobarUsuario() {
  const m = $('aj-usuario-msg'), pc = A.pc || (servidaPorPC ? location.origin : '');
  if (!pc) { m.textContent = A.usuario ? `Usuario ${A.usuario}. Falta la dirección del PC para comprobarlo.` : ''; return; }
  try {
    const j = await (await fetch(pc.replace(/\/$/, '') + '/api/usuarios')).json();
    const dl = $('aj-usuarios'); dl.innerHTML = '';
    for (const u of j.usuarios || []) { const o = document.createElement('option'); o.value = u.id; o.label = u.nombre || u.id; dl.appendChild(o); }
    const yo = (j.usuarios || []).find((u) => u.id === A.usuario);
    m.textContent = !A.usuario ? `Elige tu usuario: ${(j.usuarios || []).map((u) => u.id).join(', ')}.` : yo ? `${yo.id}${yo.nombre ? ' · ' + yo.nombre : ''}: tus recorridos se guardan en Recorridos/${yo.id}, por año y mes.` : `${A.usuario} no está dado de alta en el PC. Los recorridos esperan en el móvil.`;
  } catch { m.textContent = A.usuario ? `Usuario ${A.usuario} (sin comprobar: no llega al PC).` : ''; }
}
$('aj-voz').onchange = (e) => { A.voz = e.target.checked; guardarAjustes(A); voz.configurar({ activa: A.voz }); if (A.voz) decir(voz.mensaje('activada')); };
$('aj-estilo-voz').onclick = (e) => { const v = e.target.dataset.v; if (!v) return; A.estiloVoz = v; guardarAjustes(A); voz.configurar({ estilo: v }); pintarAjustes(); decir(voz.mensaje('activada'), true); };
$('aj-nombre-voz').onchange = (e) => { A.nombreVoz = e.target.value; guardarAjustes(A); voz.configurar({ nombre: A.nombreVoz }); decir(voz.mensaje('activada'), true); };
// Voz de ElevenLabs (ver voz-eleven.js)
function pintarEleven() {
  const sel = $('aj-eleven-voz');
  if (A.vozEleven && ![...sel.options].some((o) => o.value === A.vozEleven)) {
    const o = document.createElement('option'); o.value = A.vozEleven; o.textContent = A.nombreVozEleven || A.vozEleven; sel.appendChild(o);
  }
  sel.value = A.vozEleven || '';
  $('aj-eleven').value = A.claveEleven || '';
  document.querySelectorAll('#aj-eleven-modelo button').forEach((b) => b.classList.toggle('activo', b.dataset.v === A.modeloEleven));
  document.querySelectorAll('#aj-eleven-vel button').forEach((b) => b.classList.toggle('activo', +b.dataset.v === +A.velEleven));
}
$('aj-eleven').onchange = (e) => {
  A.claveEleven = e.target.value.trim(); guardarAjustes(A); ponerEleven();
  if (/^AIza/.test(A.claveEleven)) { $('aj-eleven-msg').textContent = 'Esa es una clave de Gemini (empieza por AIza). Va más arriba, en ASISTENTE DE VOZ. La de ElevenLabs empieza por sk_.'; return; }
  if (A.claveEleven) cargarVocesEleven();
};
async function cargarVocesEleven() {
  const m = $('aj-eleven-msg'), sel = $('aj-eleven-voz');
  if (!A.claveEleven) { m.textContent = 'Pega primero la clave de ElevenLabs.'; return; }
  m.textContent = 'Cargando voces…';
  // La voz elegida ya viene puesta: aunque la clave no pueda listar voces, puede hablar.
  try {
    const vs = await voz.eleven.listarVoces(A.claveEleven);
    sel.innerHTML = '<option value="">— elige una voz —</option>';
    for (const v of vs) { const o = document.createElement('option'); o.value = v.id; o.textContent = v.detalle ? `${v.nombre} (${v.detalle})` : v.nombre; sel.appendChild(o); }
    sel.value = vs.some((v) => v.id === A.vozEleven) ? A.vozEleven : '';
    const selA = $('aj-voz-alertas');
    selA.innerHTML = '<option value="">Voz del móvil (grave)</option>';
    for (const v of vs) { const o = document.createElement('option'); o.value = v.id; o.textContent = v.detalle ? `${v.nombre} (${v.detalle})` : v.nombre; selA.appendChild(o); }
    selA.value = vs.some((v) => v.id === A.vozAlertas) ? A.vozAlertas : '';
    const c = await voz.eleven.cupo(A.claveEleven).catch(() => null);
    m.textContent = `${vs.length} voces en tu cuenta.` + (c ? ` Cupo usado este mes: ${c.usados.toLocaleString('es-ES')} de ${c.limite.toLocaleString('es-ES')} caracteres.` : '');
  } catch (e) { m.textContent = e.message; }
}
$('aj-eleven-cargar').onclick = cargarVocesEleven;
$('aj-eleven-voz').onchange = (e) => {
  A.vozEleven = e.target.value; A.nombreVozEleven = e.target.selectedOptions[0]?.textContent || ''; guardarAjustes(A); ponerEleven();
  if (A.vozEleven) voz.decir('Atlas cero dos, operativo. ¿Qué necesita?', true, true);
};
$('aj-eleven-modelo').onclick = (e) => { const v = e.target.dataset.v; if (!v) return; A.modeloEleven = v; guardarAjustes(A); ponerEleven(); pintarEleven(); };
$('aj-eleven-vel').onclick = (e) => { const v = +e.target.dataset.v; if (!v) return; A.velEleven = v; guardarAjustes(A); ponerEleven(); pintarEleven(); voz.decir('Atlas cero dos, operativo. ¿Qué necesita?', true, true); };
$('aj-eleven-probar').onclick = async () => {
  const m = $('aj-eleven-msg');
  if (!voz.eleven.activa()) { m.textContent = 'Falta la clave o la voz.'; return; }
  m.textContent = 'Generando…';
  try { await voz.eleven.audio('Atlas cero dos en línea. Gasolinera más barata a doce kilómetros. Cambio.'); m.textContent = 'Funciona. Escucha la prueba.'; voz.decir('Atlas cero dos en línea. Gasolinera más barata a doce kilómetros. Cambio.', true, true); }
  catch (e) { m.textContent = e.message; }
};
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
    comprobarUsuario();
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
// Autoactualización: al arrancar (y al volver a la app tras un rato) busca versión nueva y, si la hay,
// la descarga sola y abre el instalador de Android (basta con pulsar «Actualizar»). Nunca con ruta en marcha.
let autoEnCurso = false;
async function autoActualizar() {
  if (!nativa || vistaOnix || autoEnCurso || ruta || simulador) return;
  if (Date.now() - (A.ultimaComprobacion || 0) < 30 * 60e3) return;
  autoEnCurso = true;
  try {
    const c = await actualizacion.comprobar();
    if (!c.ultima) return; // sin conexión: se reintenta en el próximo arranque
    A.ultimaComprobacion = Date.now(); guardarAjustes(A);
    if (!c.nueva || ruta) return;
    aviso(`Descargando ATLAS v${c.ultima.nombre}…`);
    await actualizacion.instalar(c.ultima);
    aviso(`Pulsa «Actualizar» para instalar ATLAS v${c.ultima.nombre}`);
  } catch (e) {
    aviso(e?.code === 'PERMISO' ? 'Permite «Instalar apps desconocidas» para ATLAS y la próxima vez se actualizará sola' : 'No se pudo descargar la actualización');
  } finally { autoEnCurso = false; }
}
setTimeout(autoActualizar, 4000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(autoActualizar, 2000); });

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
  if (await cortex.cargarGuardadas()) { const poner = () => cortex.aplicar(map, modoActual || 'tactico'); map.isStyleLoaded() ? poner() : map.once('load', poner); }
  if (vistaOnix || (!A.pc && servidaPorPC)) map.isStyleLoaded() ? actualizarCapas(true) : map.once('load', () => actualizarCapas(true));
  mantenerEncendida(); // al abrirse sola (rutina del Bluetooth) nadie toca la pantalla
  await registro.recuperar(); pintarRec();
  if (!A.usuario && !vistaOnix) setTimeout(() => !A.usuario && aviso('Pon tu usuario en Ajustes (p. ej. CRV003) para guardar tus recorridos'), 4000);
  sincronizar();
  // En la vista previa de ONIX no se usa el GPS del PC: se enseña dónde está el móvil (posición que manda al servidor).
  if (vistaOnix) { seguirMovil(); setInterval(seguirMovil, 3000); } else arrancarGPS();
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

// ───────────────── Asistente de voz (ver asistente.js)
asistente.iniciar({ map, A, guardarAjustes, pos: () => pos, ruta: () => ruta, destino: () => destino, aPie: () => aPie,
  irA, terminarRuta, aviso, abrirPanel, cerrarPaneles, avisosEn });

// ───────────────── Capas (ver capas/indice.js) y voz de alertas
capas.registrar({
  id: 'radares', grupo: 'NAVEGACIÓN', nombre: 'Radares fijos', nota: 'Los círculos de los radares en el mapa. Los avisos de radar siguen igual aunque los ocultes.',
  encender: ({ map }) => ['radares', 'radares-limite'].forEach((id) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', 'visible')),
  apagar: ({ map }) => ['radares', 'radares-limite'].forEach((id) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', 'none')),
  reponer: ({ map }) => {},
});
// Los radares se ven por defecto: si nunca se ha tocado su interruptor, empieza encendido.
if (A.capas?.radares === undefined) { A.capas = { ...(A.capas || {}), radares: true }; guardarAjustes(A); }
map.on('style.load', () => { if (A.capas?.radares === false) ['radares', 'radares-limite'].forEach((id) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', 'none')); });
capas.iniciar({ map, A, guardarAjustes, aviso, abrirPanel, modo: () => modoActual, pos: () => pos, ruta: () => ruta,
  decir, alerta: (t) => voz.alerta(t) });
function pintarAlertas() {
  $('aj-alertas').checked = A.alertasMeteo !== false;
  $('aj-alertas-amarillas').checked = A.alertasAmarillas !== false;
  $('aj-firms').value = A.claveFirms || '';
  const sel = $('aj-voz-alertas');
  if (A.vozAlertas && ![...sel.options].some((o) => o.value === A.vozAlertas)) {
    const o = document.createElement('option'); o.value = A.vozAlertas; o.textContent = A.nombreVozAlertas || A.vozAlertas; sel.appendChild(o);
  }
  sel.value = A.vozAlertas || '';
}
$('aj-alertas').onchange = (e) => { A.alertasMeteo = e.target.checked; guardarAjustes(A); voz.configurar({ alertas: A.alertasMeteo }); };
$('aj-firms').onchange = (e) => { A.claveFirms = e.target.value.trim(); guardarAjustes(A); };
$('aj-alertas-amarillas').onchange = (e) => { A.alertasAmarillas = e.target.checked; guardarAjustes(A); };
$('aj-voz-alertas').onchange = (e) => {
  A.vozAlertas = e.target.value; A.nombreVozAlertas = e.target.selectedOptions[0]?.textContent || ''; guardarAjustes(A);
  voz.configurar({ vozAlertas: A.vozAlertas }); $('aj-probar-alerta').click();
};
$('aj-probar-alerta').onclick = () => {
  if (!A.voz) return aviso('La voz está apagada (ATLAS 01)');
  if (A.alertasMeteo === false) return aviso('Activa antes las alertas por voz');
  voz.alerta('Comandante, aviso naranja por viento en su ruta, hasta las 21 horas.', true);
};
$('as-cerrar').onclick = () => { asistente.cerrar(); cerrarPaneles(); };
$('aj-gemini').onchange = (e) => {
  A.claveGemini = e.target.value.trim(); A.modeloGemini = ''; guardarAjustes(A);
  const m = $('aj-ia-msg');
  if (/^sk_/.test(A.claveGemini)) m.textContent = 'Esa es una clave de ElevenLabs (empieza por sk_). Va más abajo, en VOZ DEL ASISTENTE. La de Gemini empieza por AIza.';
  else if (A.claveGemini && !/^AIza/.test(A.claveGemini)) m.textContent = 'Ojo: las claves de Gemini empiezan por AIza. Comprueba que la has copiado entera.';
  else if (A.claveGemini) $('aj-probar-ia').click();
};
$('aj-combustible').onclick = (e) => { const v = e.target.dataset.v; if (!v) return; A.combustible = v; guardarAjustes(A); pintarAjustes(); };
$('aj-probar-ia').onclick = async () => {
  const m = $('aj-ia-msg'); m.textContent = 'Probando…';
  try { m.textContent = 'Gemini responde: ' + await asistente.probarClave(); } catch (e) { m.textContent = e.message; }
};

window.atlas = { map, irA, simular, estado: () => ({ pos, vel, rumboActual, ruta, destino }) }; // para depurar
