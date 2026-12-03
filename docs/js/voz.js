// Voz de ATLAS. Usa la síntesis de voz del móvil y, en estilo RADIO, la envuelve como una
// transmisión: chasquido y ruido al abrir canal, frase seca y pitido de cierre («roger beep»).
// El navegador no deja filtrar la voz sintetizada; el efecto de radio va en los sonidos de alrededor.
// Si existen frases grabadas (docs/voz/radio, ya con filtro de radio), el estilo RADIO las usa en lugar
// de la voz del móvil; lo que no se pueda decir con ellas (p. ej. nombres de calles) se omite.

import { CLIPS } from './voz-clips.mjs';
import { VozNativa } from './nativo.js';
import * as eleven from './voz-eleven.js';

let ctx = null;
// En la app Android (WebView) no hay speechSynthesis: se usa la voz del sistema con un plugin nativo.
const TTS = VozNativa;
const hayVozSistema = () => !!TTS || 'speechSynthesis' in window;
let turno = 0;
let voces = [];
let cola = [];
let hablando = false;
let guardia = null;
let opciones = { activa: true, estilo: 'radio', nombre: '', vozAlertas: '', alertas: true };

export function configurar(o) { opciones = { ...opciones, ...o }; }

// ───────────────── Voces disponibles
const MASCULINAS = /jorge|pablo|diego|enrique|carlos|[aá]lvaro|juan|miguel|antonio|ra[uú]l|male|hombre|eed|eef/i;
function cargarVoces() { voces = speechSynthesis.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('es')); }
if ('speechSynthesis' in window) { cargarVoces(); speechSynthesis.addEventListener?.('voiceschanged', cargarVoces); }

export const listaVoces = () => voces.map((v) => v.name);

function elegirVoz() {
  if (opciones.nombre) { const v = voces.find((x) => x.name === opciones.nombre); if (v) return v; }
  const es = voces.filter((v) => v.lang === 'es-ES' || v.lang === 'es_ES');
  const grupo = es.length ? es : voces;
  // En radio se prefiere voz masculina si el sistema la nombra como tal.
  if (opciones.estilo === 'radio') { const m = grupo.find((v) => MASCULINAS.test(v.name)); if (m) return m; }
  return grupo.find((v) => v.localService) || grupo[0] || null;
}

// ───────────────── Sonidos (Web Audio)
export function audio() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') ctx.resume();
  } catch { return null; }
  return ctx;
}

function ruido(c, t, dur, vol, frec = 1900) {
  const n = Math.max(1, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource(); src.buffer = buf;
  const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = frec; f.Q.value = 0.9;
  const g = c.createGain();
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(c.destination); src.start(t); src.stop(t + dur);
}

function tono(c, t, frec, dur, vol, tipo = 'square') {
  const o = c.createOscillator(), g = c.createGain();
  o.type = tipo; o.frequency.value = frec;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.01);
}

// Apertura de canal: chasquido + soplo de estática.
function abrirCanal() {
  const c = audio(); if (!c) return;
  const t = c.currentTime + 0.01;
  tono(c, t, 2400, 0.012, 0.05);
  ruido(c, t + 0.01, 0.16, 0.07);
}

// Cierre: pitido corto de fin de transmisión + cola de estática.
function cerrarCanal() {
  const c = audio(); if (!c) return;
  const t = c.currentTime + 0.02;
  tono(c, t, 1250, 0.075, 0.05, 'sine');
  ruido(c, t + 0.08, 0.22, 0.06, 1500);
}

export function pitido(veces = 2, frec = 880) {
  const c = audio(); if (!c) return;
  for (let i = 0; i < veces; i++) tono(c, c.currentTime + i * 0.18, frec, 0.12, 0.12);
}

// ───────────────── Hablar (con cola propia para que cada frase tenga su apertura y cierre)
// asistente = true: frase del asistente de voz, que usa la voz de ElevenLabs si está configurada.
// Las indicaciones de conducción siguen siempre con su voz de siempre.
export function decir(mensaje, urgente = false, asistente = false) {
  if (!opciones.activa || !mensaje) return;
  const m = typeof mensaje === 'string' ? { texto: mensaje } : mensaje;
  if (asistente === 'alerta') return alerta(m.texto, urgente);
  const el = asistente && eleven.activa() && !!m.texto;
  const grabado = !el && usarGrabadas() && m.clips?.length;
  if (!el && !grabado && !hayVozSistema()) return;
  if (urgente) { cola = []; parar(); terminar(false); }
  cola.push(el ? { texto: m.texto, eleven: true, clips: m.clips } : grabado ? { clips: m.clips } : { texto: m.texto });
  if (!hablando) siguiente();
}

// ¿Sigue hablando? (el asistente espera a que ATLAS termine antes de abrir el micrófono)
export const ocupada = () => hablando || cola.length > 0;
// Corta lo que esté diciendo (al pulsar el micrófono).
export function callar() { cola = []; parar(); terminar(false); }

function parar() {
  if (TTS) TTS.stop().catch(() => {});
  else if ('speechSynthesis' in window) speechSynthesis.cancel();
  for (const f of sonando) { try { f.stop(); } catch {} }
  sonando = [];
}

function siguiente() {
  const item = cola.shift();
  if (!item) return;
  hablando = true;
  if (item.alerta) return reproducirAlerta(item);
  if (item.eleven) return reproducirEleven(item);
  if (item.clips) return reproducir(item.clips);
  hablarSistema(item.texto);
}

// Voz del móvil (respaldo de ElevenLabs y voz por defecto).
function hablarSistema(texto) {
  if (!hayVozSistema()) return terminar(true);
  const radio = opciones.estilo === 'radio';
  const mio = ++turno, fin = () => { if (mio === turno) terminar(true); };
  guardia = setTimeout(fin, 2500 + texto.length * 110);
  if (TTS) {
    const hablar = () => TTS.speak({ text: texto, lang: 'es-ES', rate: radio ? 0.95 : 1, pitch: radio ? 0.75 : 1, volume: 1, category: 'playback' }).then(fin, fin);
    if (radio) { abrirCanal(); setTimeout(hablar, 170); } else hablar();
    return;
  }
  const u = new SpeechSynthesisUtterance(texto);
  u.lang = 'es-ES';
  const v = elegirVoz(); if (v) u.voice = v;
  u.rate = radio ? 1.12 : 1.05;
  u.pitch = radio ? 0.72 : 1;
  u.onend = u.onerror = fin; // y si el sistema no avisa del final, la guardia evita que la cola se atasque
  if (radio) { abrirCanal(); setTimeout(() => speechSynthesis.speak(u), 170); }
  else speechSynthesis.speak(u);
}

// ───────────────── Voz de alertas («Comandante, …»)
// Tercera voz, distinta de ATLAS 01 (navegación) y ATLAS 02 (asistente): avisos meteorológicos y, más
// adelante, del resto de capas. Suena con un tono de alerta propio. Con ElevenLabs usa la voz elegida
// para alertas; sin ella, la voz del móvil más grave y pausada.
export function alerta(texto, urgente = false) {
  if (!opciones.activa || !opciones.alertas || !texto) return;
  const t = /^comandante\b/i.test(texto) ? texto : 'Comandante, ' + texto.charAt(0).toLowerCase() + texto.slice(1);
  if (urgente) { cola = []; parar(); terminar(false); }
  // Una alerta no corta una indicación de conducción: espera su turno, pero va delante de lo demás.
  const i = cola.findIndex((x) => !x.alerta);
  cola.splice(i < 0 ? cola.length : i, 0, { texto: t, alerta: true });
  if (!hablando) siguiente();
}

// Tono de alerta: dos notas descendentes, dos veces.
function tonoAlerta(c) {
  const t = c.currentTime + 0.02;
  for (let i = 0; i < 2; i++) { tono(c, t + i * 0.36, 988, 0.15, 0.09, 'triangle'); tono(c, t + i * 0.36 + 0.17, 740, 0.15, 0.09, 'triangle'); }
  return 0.75;
}

async function reproducirAlerta(item) {
  const c = audio(), mio = ++turno;
  const espera = c ? tonoAlerta(c) : 0;
  const vozId = opciones.vozAlertas;
  if (c && vozId && eleven.activa(vozId)) {
    try {
      const datos = await eleven.audio(item.texto, 7000, vozId);
      if (mio !== turno) return;
      const b = await c.decodeAudioData(datos);
      if (mio !== turno) return;
      const f = c.createBufferSource(); f.buffer = b;
      f.connect(c.destination);
      f.start(Math.max(c.currentTime, c.currentTime + espera - 0.1)); sonando.push(f);
      guardia = setTimeout(() => { if (mio === turno) { sonando = []; terminar(true); } }, (b.duration + espera + 0.1) * 1000);
      return;
    } catch (e) { console.warn('Alertas (ElevenLabs):', e.message); if (mio !== turno) return; }
  }
  // Voz del móvil, más grave y pausada que las otras dos.
  setTimeout(() => {
    if (mio !== turno || !hayVozSistema()) return mio === turno && terminar(true);
    const fin = () => { if (mio === turno) terminar(true); };
    guardia = setTimeout(fin, 2500 + item.texto.length * 120);
    if (TTS) { TTS.speak({ text: item.texto, lang: 'es-ES', rate: 0.88, pitch: 0.6, volume: 1, category: 'playback' }).then(fin, fin); return; }
    const u = new SpeechSynthesisUtterance(item.texto);
    u.lang = 'es-ES'; const v = elegirVoz(); if (v) u.voice = v;
    u.rate = 0.92; u.pitch = 0.55; u.onend = u.onerror = fin;
    speechSynthesis.speak(u);
  }, espera * 1000);
}

// Filtro de radio sobre una voz grabada o generada: banda estrecha de walkie, un poco de saturación y ruido.
function cadenaRadio(c, destino) {
  const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 320;
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3300;
  const pico = c.createBiquadFilter(); pico.type = 'peaking'; pico.frequency.value = 1700; pico.gain.value = 5; pico.Q.value = 1;
  const sat = c.createWaveShaper(); const n = 1024, curva = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curva[i] = Math.tanh(2.2 * x) / Math.tanh(2.2); }
  sat.curve = curva;
  const g = c.createGain(); g.gain.value = 0.9;
  hp.connect(lp).connect(pico).connect(sat).connect(g).connect(destino);
  return hp;
}

// ElevenLabs: se pide (o se saca de la caché) el audio y se reproduce, con efecto de radio en estilo RADIO.
async function reproducirEleven(item) {
  const c = audio(), mio = ++turno;
  const radio = opciones.estilo === 'radio';
  try {
    if (!c) throw new Error('Sin audio');
    const datos = await eleven.audio(item.texto);
    if (mio !== turno) return; // se canceló mientras llegaba
    const b = await c.decodeAudioData(datos);
    if (mio !== turno) return;
    if (radio) abrirCanal();
    const f = c.createBufferSource(); f.buffer = b;
    f.connect(radio ? cadenaRadio(c, c.destination) : c.destination);
    const t = c.currentTime + (radio ? 0.17 : 0.02);
    if (radio) ruidoFondo(c, t, b.duration);
    f.start(t); sonando.push(f);
    guardia = setTimeout(() => { if (mio === turno) { sonando = []; terminar(true); } }, (b.duration + (radio ? 0.25 : 0.05)) * 1000);
  } catch (e) {
    console.warn('ElevenLabs:', e.message);
    if (mio !== turno) return;
    // Respaldo: frases grabadas si las hay, y si no, la voz del móvil.
    if (usarGrabadas() && item.clips?.length) return reproducir(item.clips);
    hablarSistema(item.texto);
  }
}
// Siseo suave debajo de la voz, como en una transmisión real.
function ruidoFondo(c, t, dur) {
  const n = Math.max(1, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * 0.012;
  const src = c.createBufferSource(); src.buffer = buf;
  const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2000; f.Q.value = 0.7;
  src.connect(f).connect(c.destination); src.start(t); sonando.push(src);
}
export { eleven };

function terminar(seguir) {
  turno++;
  clearTimeout(guardia); guardia = null;
  if (!hablando) return;
  hablando = false;
  if (opciones.estilo === 'radio') cerrarCanal();
  if (seguir) setTimeout(siguiente, opciones.estilo === 'radio' ? 350 : 0);
}

// ───────────────── Frases grabadas
// El orden coincide con la lista de grabación (herramientas/frases-radio.txt).
export { CLIPS };
const RUTA_CLIPS = 'voz/radio/';
let disponibles = null; // Set de frases grabadas, o null si no hay
const buffers = new Map();
let sonando = [];

const usarGrabadas = () => opciones.estilo === 'radio' && !!disponibles?.size;
export const hayGrabadas = () => !!disponibles?.size;

// Carga la lista de frases grabadas (si existe). Los audios se descargan al primer uso.
export async function cargarGrabadas() {
  try {
    const r = await fetch(RUTA_CLIPS + 'lista.json');
    if (!r.ok) return false;
    disponibles = new Set((await r.json()).frases || []);
    return disponibles.size > 0;
  } catch { return false; }
}

async function buffer(id) {
  if (buffers.has(id)) return buffers.get(id);
  const c = audio();
  const datos = await (await fetch(RUTA_CLIPS + id + '.mp3')).arrayBuffer();
  const b = await c.decodeAudioData(datos);
  buffers.set(id, b);
  return b;
}

async function reproducir(ids) {
  const c = audio(), mio = ++turno;
  try {
    const bs = await Promise.all(ids.filter((i) => disponibles.has(i)).map(buffer));
    if (mio !== turno) return; // se canceló mientras cargaba
    if (!c || !bs.length) return terminar(true);
    abrirCanal();
    let t = c.currentTime + 0.17;
    for (const b of bs) {
      const f = c.createBufferSource(); f.buffer = b; f.connect(c.destination); f.start(t);
      sonando.push(f); t += b.duration + 0.18;
    }
    guardia = setTimeout(() => { sonando = []; terminar(true); }, (t - c.currentTime) * 1000);
  } catch { if (mio === turno) terminar(true); }
}

const DISTANCIAS = [[2000, 'd2000'], [1000, 'd1000'], [500, 'd500'], [300, 'd300'], [200, 'd200'], [100, 'd100'], [50, 'd50']];
const clipDistancia = (m) => m == null ? null : DISTANCIAS.reduce((a, b) => (Math.abs(b[0] - m) < Math.abs(a[0] - m) ? b : a))[1];
const LIMITES = { 30: 'l30', 50: 'l50', 60: 'l60', 70: 'l70', 80: 'l80', 90: 'l90', 100: 'l100', 120: 'l120' };

// Maniobra de OSRM → frase grabada.
function clipManiobra(paso) {
  if (!paso) return null;
  const { type: t, modifier: m = 'straight', exit } = paso.maneuver || {};
  const lado = (der, izq) => (/right/.test(m) ? der : /left/.test(m) ? izq : 'recto');
  if (t === 'arrive') return 'vista';
  if (t === 'depart') return null;
  if ((t === 'roundabout' || t === 'rotary' || t === 'roundabout turn') && exit) return exit >= 1 && exit <= 5 ? 'rot' + exit : null;
  if (t === 'off ramp') return 'salida';
  if (t === 'on ramp' || t === 'merge') return 'incorporese';
  if (t === 'fork') return lado('mdcha', 'mizq');
  if (t === 'end of road') return lado('findcha', 'finizq');
  if (t === 'exit roundabout' || t === 'exit rotary') return 'recto';
  if (m === 'uturn') return 'vuelta';
  return { right: 'dcha', left: 'izq', 'slight right': 'ldcha', 'slight left': 'lizq', 'sharp right': 'cdcha', 'sharp left': 'cizq' }[m] || 'recto';
}

function clips(clave, d) {
  const lista = (...x) => (x.includes(null) || x.includes(undefined) ? null : x);
  switch (clave) {
    case 'ruta': return ['enlinea', 'rutaok', 'cambio'];
    case 'maniobra': return lista(clipDistancia(d.metros), clipManiobra(d.paso));
    case 'llegaras': return lista(clipDistancia(d.metros), 'vista');
    case 'ahora': return lista('ejecute', clipManiobra(d.paso));
    case 'llegada': return ['alcanzado'];
    case 'recalculo': return ['recalculo'];
    case 'radar': return LIMITES[d.limite] ? ['radar', LIMITES[d.limite]] : ['radar'];
    case 'exceso': return ['exceso'];
    case 'activada': return ['operativas', 'cambio'];
    default: return null;
  }
}

// Mensaje para decir(): texto para la voz del móvil y, si se puede, frases grabadas.
export function mensaje(clave, d = {}) { return { texto: frase(clave, d), clips: clips(clave, d) }; }

// ───────────────── Frases (normal y radio)
const minus = (t) => t.charAt(0).toLowerCase() + t.slice(1);
const punto = (t) => /[.!?]$/.test(t) ? t : t + '.';
// En radio, órdenes de usted: «gira» → «gire», «toma» → «tome»…
const USTED = [[/\bgira\b/gi, 'gire'], [/\bsal\b/gi, 'salga'], [/\btoma\b/gi, 'tome'], [/\bincorpórate\b/gi, 'incorpórese'],
  [/\bmantente\b/gi, 'manténgase'], [/\bcontinúa\b/gi, 'continúe'], [/\bda la vuelta\b/gi, 'dé la vuelta'], [/\bsigue\b/gi, 'siga']];
const usted = (t = '') => {
  // Solo la orden: los nombres de calles y destinos (tras «por» o «hacia») no se tocan.
  const i = t.search(/ (por|hacia) /), orden = i < 0 ? t : t.slice(0, i), resto = i < 0 ? '' : t.slice(i);
  return aUsted(orden) + resto;
};
const aUsted = (t) => USTED.reduce((x, [re, r]) => x.replace(re, (m) => (m[0] === m[0].toUpperCase() ? r[0].toUpperCase() + r.slice(1) : r)), t);

export function frase(clave, d = {}) {
  const r = opciones.estilo === 'radio';
  switch (clave) {
    case 'ruta': return r
      ? `Atlas en línea. Destino, ${d.lugar}. ${d.distancia}, ${d.tiempo} estimados. ${punto(usted(d.primera || ''))} Cambio.`
      : `Ruta a ${d.lugar}. ${d.distancia}, ${d.tiempo}. ${d.primera || ''}`;
    case 'maniobra': return r ? `${d.distancia}. ${punto(usted(d.texto))}` : `En ${d.distancia}, ${minus(d.texto)}`;
    case 'llegaras': return r ? `${d.distancia}. Objetivo a la vista.` : `En ${d.distancia}, llegarás a tu destino`;
    case 'ahora': return r ? `Ejecute. ${punto(usted(d.texto))}` : d.texto;
    case 'llegada': return r ? 'Objetivo alcanzado. Fin de la transmisión.' : 'Has llegado a tu destino';
    case 'recalculo': return r ? 'Desvío detectado. Nueva ruta establecida.' : 'Ruta recalculada';
    case 'radar': return r
      ? `Alerta. Radar a ${d.distancia}.${d.limite ? ` Límite, ${d.limite}.` : ''}`
      : `Radar a ${d.distancia}${d.limite ? `. Límite ${d.limite}` : ''}`;
    case 'exceso': return r ? 'Exceso de velocidad. Reduzca.' : 'Reduce la velocidad';
    case 'activada': return r ? 'Atlas. Comunicaciones operativas. Cambio.' : 'Voz activada';
    default: return '';
  }
}
