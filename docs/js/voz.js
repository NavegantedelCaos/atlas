// Voz de ATLAS. Usa la síntesis de voz del móvil y, en estilo RADIO, la envuelve como una
// transmisión: chasquido y ruido al abrir canal, frase seca y pitido de cierre («roger beep»).
// El navegador no deja filtrar la voz sintetizada; el efecto de radio va en los sonidos de alrededor.

let ctx = null;
let voces = [];
let cola = [];
let hablando = false;
let guardia = null;
let opciones = { activa: true, estilo: 'radio', nombre: '' };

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
export function decir(texto, urgente = false) {
  if (!opciones.activa || !texto || !('speechSynthesis' in window)) return;
  if (urgente) { cola = []; speechSynthesis.cancel(); terminar(false); }
  cola.push(texto);
  if (!hablando) siguiente();
}

function siguiente() {
  const texto = cola.shift();
  if (!texto) return;
  hablando = true;
  const radio = opciones.estilo === 'radio';
  const u = new SpeechSynthesisUtterance(texto);
  u.lang = 'es-ES';
  const v = elegirVoz(); if (v) u.voice = v;
  u.rate = radio ? 1.12 : 1.05;
  u.pitch = radio ? 0.72 : 1;
  u.onend = u.onerror = () => terminar(true);
  // Si el sistema no avisa del final, la cola no se queda atascada.
  guardia = setTimeout(() => terminar(true), 2500 + texto.length * 110);
  if (radio) { abrirCanal(); setTimeout(() => speechSynthesis.speak(u), 170); }
  else speechSynthesis.speak(u);
}

function terminar(seguir) {
  clearTimeout(guardia); guardia = null;
  if (!hablando) return;
  hablando = false;
  if (opciones.estilo === 'radio') cerrarCanal();
  if (seguir) setTimeout(siguiente, opciones.estilo === 'radio' ? 350 : 0);
}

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
