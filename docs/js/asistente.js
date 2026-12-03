// Asistente de voz de ATLAS: «búscame una gasolinera», «un hotel barato cerca», «llévame a Valencia».
// Escucha con el reconocimiento de voz del móvil, entiende las órdenes típicas aquí mismo (sin IA, sin
// gastar nada) y, para lo que no entiende o si le hablas libre, pregunta a Gemini (nivel gratuito, con
// tu clave de Google AI Studio en Ajustes). Busca sitios a lo largo de tu ruta o cerca, te dice los
// mejores por voz y lanza la ruta cuando eliges («la primera», «vamos», «la más barata»).
import { Escucha } from './nativo.js';
import * as voz from './voz.js';
import { CATEGORIAS, COMBUSTIBLES, sinTildes, buscar } from './sitios.js';
import { formatoDistancia } from './geo.js';
import { prevision, textoPrevision } from './tiempo.js';

let X = null; // contexto que da app.js: { map, A, guardarAjustes, pos, ruta, destino, aPie, irA, terminarRuta, decir, aviso, abrirPanel, cerrarPaneles }
let escuchando = false, ultimos = [], marcas = [], historial = [], esperandoEleccion = false;
const $ = (id) => document.getElementById(id);

export function iniciar(contexto) {
  X = contexto;
  $('b-voz').onclick = () => (escuchando ? parar() : conversar());
  $('as-hablar').onclick = () => conversar();
  if (Escucha) Escucha.addListener('parcial', (e) => mostrarOido(e.texto + '…')).catch(() => {});
}

// ───────────────── Micrófono
let reconWeb = null;
function escuchar() {
  if (Escucha) return Escucha.escuchar({ idioma: 'es-ES' }).then((r) => r.texto || '');
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return Promise.reject(new Error('Este navegador no tiene reconocimiento de voz'));
  return new Promise((ok, mal) => {
    const r = (reconWeb = new SR());
    r.lang = 'es-ES'; r.interimResults = true; r.maxAlternatives = 1;
    let final = '';
    r.onresult = (e) => { const t = [...e.results].map((x) => x[0].transcript).join(' '); mostrarOido(t + '…'); if (e.results[e.results.length - 1].isFinal) final = t; };
    r.onerror = (e) => (e.error === 'no-speech' || e.error === 'aborted' ? ok('') : mal(new Error('Micrófono: ' + e.error)));
    r.onend = () => { reconWeb = null; ok(final); };
    r.start();
  });
}
function parar() {
  if (Escucha) Escucha.parar().catch(() => {});
  if (reconWeb) reconWeb.abort();
}

function ponerEstado(e) {
  escuchando = e === 'escuchando';
  $('b-voz').classList.toggle('escuchando', escuchando);
  $('b-voz').classList.toggle('pensando', e === 'pensando');
  $('as-estado').textContent = { escuchando: 'ESCUCHANDO…', pensando: 'BUSCANDO…', '': '' }[e] ?? '';
}
const mostrarOido = (t) => { $('as-oido').textContent = t ? `«${t}»` : ''; };
const mostrarRespuesta = (t) => { $('as-resp').textContent = t || ''; };

// Habla y espera a que ATLAS termine (para no escucharse a sí mismo al abrir el micrófono).
async function hablar(texto, abrirDespues = false) {
  mostrarRespuesta(texto);
  if (!X.A.voz) { if (!abrirDespues) X.aviso(texto); return; }
  voz.decir(texto, true, true); // voz del asistente (ElevenLabs si está configurada)
  if (!abrirDespues) return;
  await new Promise((ok) => setTimeout(ok, 400));
  for (let i = 0; i < 120 && voz.ocupada(); i++) await new Promise((ok) => setTimeout(ok, 150));
  await new Promise((ok) => setTimeout(ok, 250));
}

// Un turno: escuchar, entender y actuar.
async function conversar() {
  voz.callar();
  X.abrirPanel('p-asistente');
  if (!esperandoEleccion) { mostrarRespuesta(''); mostrarOido(''); }
  voz.pitido(1, 1320);
  ponerEstado('escuchando');
  let texto = '';
  try { texto = (await escuchar()).trim(); }
  catch (e) { ponerEstado(''); return hablar(e.message.includes('permiso') ? 'Necesito permiso para el micrófono.' : e.message); }
  ponerEstado('');
  mostrarOido(texto);
  if (!texto) { if (esperandoEleccion) return; return hablar('No le he oído.'); }
  try { await atender(texto); } catch (e) { ponerEstado(''); console.warn(e); hablar('Algo ha fallado: ' + (e.message || e)); }
}

// ───────────────── Entender
const RE = {
  cancelar: /^(nada|cancela(r)?|olvidalo|dejalo|ninguna?|no gracias|no)\b/,
  terminar: /(termina|cancela|quita|para|deten|anula)\w* (la |esta )?(ruta|navegacion)/,
  ir: /^(?:llevame|vamos|ir|ve|navega|navegar|ruta|guiame|quiero ir)\s+(?:a|al|hasta|hacia|para)\s+(?:la |el )?(.+)$/,
  cerca: /\b(cerca|aqui|alrededor|por aqui|por la zona|cercan[oa]s?)\b/,
  ruta: /\b(en (la|mi) ruta|de camino|por el camino|en el camino|a lo largo|siguiente|proxim[oa]|mas adelante|por delante)\b/,
};
const ORDINALES = [/\b(primer[oa]?|uno|una|1)\b/, /\b(segund[oa]|dos|2)\b/, /\b(tercer[oa]?|tres|3)\b/, /\b(cuart[oa]|cuatro|4)\b/, /\b(quint[oa]|cinco|5)\b/];
const MARCAS = /\b(repsol|cepsa|moeve|bp|shell|galp|ballenoil|plenoil|petronor|disa|avia|carrefour|alcampo|eroski|campsa|petroprix|valcarce|esclatoil|bonarea|q8|meroil|mcdonald'?s?|burger king|kfc|telepizza|vips|goiko|foster'?s|mercadona|lidl|aldi|dia|ibis|nh|b&b|melia|paradores?|parador)\b/;
// Palabras que no cambian la búsqueda; si queda alguna más, la orden es «rara» y se pregunta a la IA.
const RELLENO = new Set(('busca buscame buscar encuentra encuentrame encontrar dime dame pon ponme quiero necesito necesitamos hay tienes tengo me mi mis una un unos unas el la los las lo de del en por para a al y o con que donde hay algun alguna algo sitio sitios lugar lugares ' +
  'cerca cercana cercano cercanas cercanos aqui alrededor zona mas menos barata barato baratas baratos economica economico economicas economicos buena bueno buenas buenos mejor ' +
  'siguiente proxima proximo ruta camino delante adelante largo atlas favor por porfa vale oye hola ver ahora ya rapido urgente pronto donde poder pueda puedo podemos se es esta este ' +
  'coche area servicio descanso echar llenar deposito repostar gasolina gasoil gasoleo diesel 95 98 glp autogas sin plomo').split(' '));

function combustibleDe(t) {
  if (/\b98\b/.test(t)) return 'g98';
  if (/\b95\b|sin plomo|\bgasolina\b/.test(t)) return 'g95'; // «gasolinera» no cuenta
  if (/\b(glp|autogas)\b/.test(t)) return 'glp';
  if (/premium/.test(t) && /diesel|gasoil|gasoleo/.test(t)) return 'gasoleoPremium';
  if (/\b(diesel|gasoil|gasoleo)\b/.test(t)) return 'gasoleoA';
  return null;
}

// Interpretación local. Devuelve una acción o null si no está claro (entonces decide la IA).
export function interpretar(textoOriginal, contexto = {}) {
  const t = sinTildes(textoOriginal).replace(/[¿?¡!.,;]/g, ' ').replace(/\s+/g, ' ').trim();
  if (contexto.eligiendo && contexto.opciones?.length) {
    const i = ORDINALES.findIndex((re) => re.test(t));
    if (i >= 0 && i < contexto.opciones.length) return { accion: 'elegir', indice: i };
    if (/mas barat|mejor precio|economic/.test(t)) return { accion: 'elegir', etiqueta: 'mejor precio' };
    if (/mas cerca/.test(t)) return { accion: 'elegir', etiqueta: 'más cerca' };
    if (/^(si|vale|vamos|venga|adelante|ok|okay|esa|ese|la mejor|perfecto|dale|correcto)\b/.test(t)) return { accion: 'elegir', indice: 0 };
  }
  const tiempo = interpretarTiempo(t);
  if (tiempo) return tiempo;
  if (RE.terminar.test(t)) return { accion: 'terminar' };
  if (RE.cancelar.test(t)) return { accion: 'cancelar' };
  const cat = Object.keys(CATEGORIAS).find((k) => CATEGORIAS[k].re.test(t));
  if (!cat && /\b(base|coche)\b/.test(t) && /(llevame|vamos|volver|vuelve|regres|ir |retorno|ruta)/.test(t)) {
    const m = t.match(/base (?!a\b)(\w+)/);
    return { accion: /coche/.test(t) ? 'coche' : 'base', nombre: m?.[1] || null };
  }
  const ir = t.match(RE.ir);
  if (ir && !cat) return { accion: 'ir', destino: textoOriginal.replace(/^.*?\b(a|al|hasta|hacia|para)\s+/i, '').trim() };
  if (!cat) return null;
  const marca = t.match(MARCAS)?.[1] || null;
  const restos = t.split(' ').filter((w) => w && !RELLENO.has(w) && !CATEGORIAS[cat].re.test(w) && !(marca && marca.includes(w)));
  const donde = RE.cerca.test(t) ? 'cerca' : RE.ruta.test(t) ? 'ruta' : null;
  const prioridad = /barat|economic|mejor precio/.test(t) ? 'precio' : /mas cerca|cercan/.test(t) ? 'cerca' : null;
  return { accion: 'buscar', cat, nombre: marca, donde, combustible: combustibleDe(t), prioridad, claro: restos.length === 0, restos };
}

// «¿Qué tiempo va a hacer?», «¿va a llover mañana en Burgos?», «el tiempo en el destino», «avisos».
const TIEMPO = /\b(tiempo|clima|llov\w*|lluvia|llueve|temperatura|grados|calor|frio|nev\w*|nieve|viento|tormenta|prevision|pronostico|meteo\w*|avisos? (meteorologic\w*|de aemet|amarillo|naranja|rojo)|aemet|chubascos?|granizo|niebla)\b/;
const NO_TIEMPO = /cuanto tiempo|tiempo (de llegada|que (falta|queda)|estimado|de viaje|hasta)|a tiempo|hace tiempo/;
const DIAS_SEMANA = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
export function interpretarTiempo(t) {
  if (!TIEMPO.test(t) || NO_TIEMPO.test(t)) return null;
  let dia = 0;
  if (/pasado manana/.test(t)) dia = 2;
  else if (/\bmanana\b/.test(t) && !/(esta|por la) manana/.test(t)) dia = 1;
  else if (/fin de semana|finde/.test(t)) dia = (6 - new Date().getDay() + 7) % 7;
  else { const d = DIAS_SEMANA.findIndex((x) => new RegExp(`\\b(el )?${x}\\b`).test(t)); if (d >= 0) dia = (d - new Date().getDay() + 7) % 7; }
  let lugar = null;
  if (/\b(destino|donde voy|a donde vamos|alli|al llegar|en la ruta|de camino|por el camino)\b/.test(t)) lugar = 'destino';
  else {
    const m = t.match(/\b(?:en|para|por)\s+(?!la ruta|el camino|el destino|la zona|aqui|esta|este|el fin|la tarde|la noche|la manana)(.+)$/);
    if (m) {
      const q = m[1].replace(/\b(hoy|manana|pasado manana|esta (tarde|noche|semana)|este fin de semana|el fin de semana|el (lunes|martes|miercoles|jueves|viernes|sabado|domingo)|ahora|por favor|atlas)\b/g, '').replace(/\s+/g, ' ').trim();
      if (q && !/^(el|la|los|las|aqui|zona|esta zona)$/.test(q)) lugar = q;
    }
  }
  return { accion: 'tiempo', dia, lugar, avisos: /aviso|aemet|alerta/.test(t) };
}

// ───────────────── Gemini (nivel gratuito de Google AI Studio)
const MODELOS = ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-2.0-flash'];
const INSTRUCCIONES = `Eres ATLAS 02 (se pronuncia «Atlas cero dos»), el asistente de voz de ATLAS, un navegador GPS para coche en España. Respondes SIEMPRE con un único objeto JSON, sin texto alrededor.
Campos:
- "accion": "buscar" (buscar sitios en el mapa), "ir" (navegar a un lugar concreto: ciudad, dirección, monumento), "tiempo" (previsión meteorológica o avisos de AEMET: la app la consulta en Open-Meteo y AEMET, así que SÍ puedes dar el tiempo), "base", "coche", "terminar" (quitar la ruta), "cancelar", "elegir" (el usuario elige un resultado de la lista anterior) o "responder" (pregunta general o charla).
- "categoria": para "buscar", una de: ${Object.keys(CATEGORIAS).join(', ')}. Si ninguna encaja, "otra" y rellena "filtros".
- "filtros": lista opcional de etiquetas de OpenStreetMap para afinar, como [{"clave":"cuisine","valor":"pizza"}], [{"clave":"diet:vegetarian","valor":"yes|only"}] o [{"clave":"shop","valor":"bakery"}].
- "nombre": marca o nombre concreto si lo pide (p. ej. "Repsol", "McDonald's"); si no, null.
- "donde": "ruta" (por delante en la ruta actual), "cerca" (alrededor) o null (que decida la app).
- "combustible": "gasoleoA", "gasoleoPremium", "g95", "g98", "glp" o null.
- "destino": para "ir", el lugar tal cual para buscarlo en el mapa.
- "indice": para "elegir", posición en la lista empezando en 0.
- "lugar": para "tiempo", la ciudad o sitio por el que pregunta; "destino" si pregunta por el destino o la ruta; null si es donde está.
- "dia": para "tiempo", 0 = hoy, 1 = mañana, 2 = pasado mañana… (máximo 6).
- "respuesta": para "responder", la respuesta hablada, breve (máximo 2 frases), en español de España, sin emojis ni símbolos. Nunca digas "continúe recto".
Las indicaciones de conducción las da otra voz, ATLAS 01; tú eres ATLAS 02. El usuario siempre quiere lo más cercano y lo más barato. Si pide algo de comer barato, usa categoria "restaurante".`;

// Pregunta a Google qué modelos «flash» tiene esta clave (los nombres cambian con el tiempo).
let modelosClave = null;
async function modelosDisponibles(clave) {
  if (modelosClave?.clave === clave) return modelosClave.lista;
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': clave } });
    if (!r.ok) {
      let motivo = ''; try { const e = (await r.json()).error || {}; motivo = [e.status, e.message].filter(Boolean).join(': '); } catch {}
      if (r.status === 400 || r.status === 401 || r.status === 403) throw new Error('Clave de Gemini rechazada: ' + (motivo || r.status));
      return [];
    }
    const nombres = ((await r.json()).models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => m.name.replace(/^models\//, ''))
      .filter((n) => /flash/.test(n) && !/image|tts|audio|live|vision|embedding|thinking|exp/.test(n));
    // Primero el alias «latest», luego las versiones estables más nuevas (las «lite» y «preview» al final).
    const peso = (n) => (/latest/.test(n) ? 0 : 10) + (/lite/.test(n) ? 3 : 0) + (/preview/.test(n) ? 2 : 0) - parseFloat((n.match(/(\d+(\.\d+)?)/) || [0, 0])[1]);
    const lista = nombres.sort((a, b) => peso(a) - peso(b)).slice(0, 4);
    modelosClave = { clave, lista };
    return lista;
  } catch (e) {
    if (/Clave/.test(e.message)) throw e;
    return [];
  }
}

async function gemini(texto, contexto) {
  const clave = (X.A.claveGemini || '').trim();
  if (!clave) return null;
  if (/^sk_/.test(clave)) throw new Error('En el campo de Gemini está la clave de ElevenLabs (empieza por sk_). La de Gemini empieza por AIza');
  const cuerpo = {
    systemInstruction: { parts: [{ text: INSTRUCCIONES }] },
    contents: [...historial, { role: 'user', parts: [{ text: `Contexto: ${JSON.stringify(contexto)}\nUsuario: ${texto}` }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: 2048 },
  };
  let ultimo;
  const lista = [X.A.modeloGemini, ...(await modelosDisponibles(clave)), ...MODELOS].filter((m, i, l) => m && l.indexOf(m) === i);
  for (const m of lista) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': clave }, body: JSON.stringify(cuerpo),
      });
      if (!r.ok) {
        // Se muestra el motivo exacto que da Google para poder diagnosticarlo.
        let motivo = '';
        try { const e = (await r.json()).error || {}; motivo = [e.status, e.message].filter(Boolean).join(': '); } catch {}
        if (r.status === 404) { ultimo = new Error(`Modelo ${m} no disponible`); continue; }
        if (r.status === 429) throw new Error('Se ha agotado el cupo gratuito de Gemini por ahora (' + (motivo || '429') + ')');
        if (/API_KEY_INVALID|API key not valid|PERMISSION_DENIED|API_KEY|SERVICE_DISABLED|has not been used/i.test(motivo) || r.status === 401 || r.status === 403)
          throw new Error('Clave de Gemini rechazada: ' + (motivo || r.status));
        ultimo = new Error(`Gemini ${r.status} con ${m}: ${motivo}`); continue; // otro error: se prueba el siguiente modelo
      }
      if (!r.ok) { ultimo = new Error('Gemini ' + r.status); continue; }
      const j = await r.json();
      const salida = (j.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
      const obj = JSON.parse(salida.slice(salida.indexOf('{'), salida.lastIndexOf('}') + 1));
      if (!X.A.modeloGemini || X.A.modeloGemini !== m) { X.A.modeloGemini = m; X.guardarAjustes(X.A); }
      historial = [...historial, cuerpo.contents.at(-1), { role: 'model', parts: [{ text: salida }] }].slice(-8);
      return obj;
    } catch (e) {
      if (/cupo|Clave/.test(e.message)) throw e;
      ultimo = e instanceof TypeError ? new Error('Sin conexión con Gemini') : e instanceof SyntaxError ? new Error(`Gemini (${m}) respondió algo que no entiendo`) : e;
    }
  }
  throw ultimo || new Error('Gemini no responde');
}

// Prueba de la clave desde Ajustes.
export async function probarClave() {
  const r = await gemini('Di solo: comunicaciones operativas', { prueba: true });
  return `${r?.respuesta || 'conectado'} (modelo ${X.A.modeloGemini || '?'})`;
}

// ───────────────── Actuar
async function atender(texto) {
  const contexto = {
    eligiendo: esperandoEleccion, opciones: ultimos,
  };
  let a = interpretar(texto, contexto);
  const clave = !!(X.A.claveGemini || '').trim();
  // Lo que no está claro (o no se entiende) se pregunta a Gemini si hay clave.
  if (clave && (!a || (a.accion === 'buscar' && !a.claro))) {
    ponerEstado('pensando');
    try {
      const g = await gemini(texto, {
        hayRuta: !!X.ruta(), destino: X.destino()?.nombre || null, aPie: X.aPie(),
        lista: esperandoEleccion ? ultimos.map((s, i) => `${i}: ${s.titulo}${s.precio ? ' ' + s.precio + '€' : ''}`) : [],
      });
      if (g) a = deGemini(g, a);
    } catch (e) {
      if (!a) { ponerEstado(''); return hablar(e.message + '.'); }
      X.aviso(e.message);
    }
  }
  esperandoEleccion = false;
  if (!a) {
    return hablar(clave ? 'No le he entendido.' : 'No le he entendido. Pruebe con: gasolinera, hotel, restaurante, el tiempo, o llévame a, y el sitio. Para hablar libre, ponga la clave de Gemini en Ajustes.');
  }
  switch (a.accion) {
    case 'cancelar': limpiar(); X.cerrarPaneles(); return hablar('Recibido.');
    case 'terminar': X.terminarRuta(false); X.cerrarPaneles(); return hablar('Ruta cancelada.');
    case 'responder': return hablar(a.respuesta || 'Sin respuesta.');
    case 'elegir': return elegir(a);
    case 'base': return irBase(a.nombre);
    case 'coche':
      if (!X.A.coche) return hablar('No tengo apuntado dónde está el coche.');
      X.irA({ nombre: 'COCHE', titulo: 'COCHE', coords: X.A.coche.coords, fijo: true }); return;
    case 'ir': return irDestino(a.destino);
    case 'tiempo': return decirTiempo(a);
    case 'buscar': return buscarYOfrecer(a);
    default: return hablar('No le he entendido.');
  }
}

function deGemini(g, local) {
  const cat = CATEGORIAS[g.categoria] ? g.categoria : local?.cat || null;
  switch (g.accion) {
    case 'buscar': return { accion: 'buscar', cat: cat || 'otra', extra: Array.isArray(g.filtros) ? g.filtros : [], nombre: g.nombre || local?.nombre || null,
      donde: g.donde || local?.donde || null, prioridad: local?.prioridad || null, combustible: COMBUSTIBLES[g.combustible] ? g.combustible : local?.combustible || null };
    case 'ir': return { accion: 'ir', destino: g.destino };
    case 'tiempo': return { accion: 'tiempo', lugar: g.lugar || null, dia: Math.min(6, Math.max(0, +g.dia || 0)), avisos: local?.avisos };
    case 'elegir': return { accion: 'elegir', indice: +g.indice || 0 };
    case 'base': case 'coche': case 'terminar': case 'cancelar': return { accion: g.accion, nombre: g.nombre };
    default: return { accion: 'responder', respuesta: g.respuesta };
  }
}

function irBase(nombre) {
  const bases = Array.isArray(X.A.bases) ? X.A.bases : X.A.base ? [{ nombre: 'BASE', ...X.A.base }] : [];
  if (!bases.length) return hablar('No hay ninguna base marcada.');
  const b = (nombre && bases.find((x) => sinTildes(x.nombre || '').includes(sinTildes(nombre)))) || bases[0];
  X.irA({ nombre: b.nombre || 'BASE', titulo: b.nombre || 'BASE', coords: b.coords, fijo: true });
}

async function irDestino(q) {
  if (!q) return hablar('¿Adónde?');
  ponerEstado('pensando');
  const c = X.pos() || X.map.getCenter().toArray();
  try {
    const r = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=1&lang=default&lat=${c[1].toFixed(3)}&lon=${c[0].toFixed(3)}`);
    const f = (await r.json()).features?.[0];
    ponerEstado('');
    if (!f) return hablar(`No encuentro ${q}.`);
    const p = f.properties;
    const titulo = p.name || [p.street, p.housenumber].filter(Boolean).join(' ') || q;
    X.irA({ nombre: [titulo, p.city].filter(Boolean).join(', '), titulo, detalle: [p.city, p.state].filter(Boolean).join(' · '), coords: f.geometry.coordinates });
  } catch { ponerEstado(''); hablar('Sin conexión con el buscador.'); }
}

// ───────────────── El tiempo (Open-Meteo) y los avisos de AEMET
async function decirTiempo(a) {
  ponerEstado('pensando');
  let punto = null, nombre = '';
  try {
    if (a.lugar === 'destino') {
      const d = X.destino();
      if (!d) { ponerEstado(''); return hablar('No hay ruta activa. ¿De qué sitio quiere el tiempo?'); }
      punto = d.coords; nombre = 'En ' + (d.titulo || d.nombre || 'el destino').split(',')[0];
    } else if (a.lugar) {
      const c = X.pos() || X.map.getCenter().toArray();
      const r = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(a.lugar)}&limit=1&lang=default&lat=${c[1].toFixed(3)}&lon=${c[0].toFixed(3)}`);
      const f = (await r.json()).features?.[0];
      if (!f) { ponerEstado(''); return hablar(`No encuentro ${a.lugar}.`); }
      punto = f.geometry.coordinates; nombre = 'En ' + (f.properties.name || a.lugar);
    } else {
      punto = X.pos() || X.map.getCenter().toArray(); nombre = X.pos() ? 'Aquí' : '';
    }
    const [d, avisos] = await Promise.all([prevision(punto), (X.avisosEn ? X.avisosEn(punto) : Promise.resolve([])).catch(() => [])]);
    ponerEstado('');
    // Avisos de AEMET del día que se pregunta.
    const inicioDia = new Date(); inicioDia.setHours(0, 0, 0, 0); inicioDia.setDate(inicioDia.getDate() + (a.dia || 0));
    const finDia = inicioDia.getTime() + 24 * 3600e3;
    const delDia = avisos.filter((x) => (!x.inicio || x.inicio < finDia) && (!x.fin || x.fin > inicioDia.getTime()));
    const textoAvisos = delDia.length ? ' ' + [...new Set(delDia.sort((p, q) => q.nivel - p.nivel).map((x) => x.texto))].slice(0, 3).join(' ') : a.avisos ? ' Sin avisos de AEMET.' : '';
    let texto = textoPrevision(d, a.dia || 0, nombre) + textoAvisos;
    // Con ruta y pregunta por aquí: también el destino, en una frase.
    if (!a.lugar && X.ruta() && X.destino() && !a.dia) {
      try {
        const dd = await prevision(X.destino().coords);
        texto += ` En el destino, ${textoPrevision(dd, 0).replace(/^Ahora .*?\. /, '').replace(/^hoy: /, '')}`;
      } catch {}
    }
    mostrarRespuesta(texto);
    $('as-nota').textContent = 'Previsión: Open-Meteo. Avisos: AEMET vía Meteoalarm.';
    return hablar(texto);
  } catch (e) {
    ponerEstado(''); console.warn(e);
    return hablar('No puedo consultar el tiempo ahora: sin conexión.');
  }
}

// Precio hablado: 1,459 → «1 euro 46».
const precioHablado = (p) => { const c = Math.round(p * 100); return `${Math.floor(c / 100)} euro ${String(c % 100).padStart(2, '0')}`; };
const precioTexto = (p) => p.toFixed(3).replace('.', ',') + ' €/L';
const distHablada = (m) => m >= 950 ? `${Math.round(m / 1000)} kilómetros` : `${Math.round(m / 50) * 50} metros`;
// Lo que se dice de cada sitio: nombre corto, a qué distancia y (si lo hay) precio.
const nombreCorto = (s) => s.titulo.split(/[,(]/)[0].trim().slice(0, 40);

async function buscarYOfrecer(a) {
  const pos = X.pos();
  if (!pos) return hablar('Sin posición GPS todavía.');
  const ruta = X.ruta();
  const donde = a.donde === 'cerca' || !ruta ? 'cerca' : 'ruta';
  const combustible = a.combustible || X.A.combustible || 'gasoleoA';
  ponerEstado('pensando');
  let r;
  try { r = { cat: a.cat, ...(await buscar({ cat: a.cat, extra: a.extra, nombre: a.nombre, donde, pos, ruta, aPie: X.aPie(), combustible })) }; }
  catch (e) { ponerEstado(''); return hablar('No puedo buscar ahora: sin conexión con el mapa.'); }
  ponerEstado('');
  const C = CATEGORIAS[a.cat] || { uno: 'sitio', varios: 'sitios' };
  const enRuta = r.z.tipo === 'ruta';
  if (!r.lista.length) {
    limpiar();
    return hablar(`No encuentro ${C.varios}${a.nombre ? ' ' + a.nombre : ''} ${enRuta ? 'en la ruta' : 'cerca'}.`);
  }
  // Si pides «la más barata» o «la más cercana», esa va la primera.
  if (a.prioridad) {
    const k = a.prioridad === 'precio' ? 'mejor precio' : 'más cerca';
    const i = r.lista.findIndex((s) => s.etiquetas?.includes(k));
    if (i > 0) r.lista.unshift(...r.lista.splice(i, 1));
  }
  ultimos = r.lista;
  pintar(r, combustible);
  const lista = r.lista.slice(0, 3);
  const partes = lista.map((s, i) => {
    const et = s.etiquetas?.length ? `, ${s.etiquetas.join(' y ')}` : '';
    return `${['Uno', 'Dos', 'Tres'][i]}${et}: ${nombreCorto(s)}, ${enRuta ? 'en' : 'a'} ${distHablada(s.dist)}${s.precio ? `, a ${precioHablado(s.precio)}` : ''}.`;
  });
  const cab = `${r.comparadas > r.lista.length ? `He comparado ${r.comparadas}. ` : ''}${r.lista.length === 1 ? `Un${/a$/.test(C.uno) ? 'a' : ''} ${C.uno}` : `${r.lista.length} ${C.varios}`} ${enRuta ? 'en ruta' : 'cerca'}${r.precios ? `, precio de ${COMBUSTIBLES[combustible].nombre}` : ''}.`;
  const nota = !r.precios && a.cat === 'gasolinera' ? ' No he podido descargar los precios: van por cercanía.'
    : !r.precios && /hotel|restaurante|cafeteria/.test(a.cat) ? ' Por cercanía: no tengo precios de estos.' : '';
  esperandoEleccion = true;
  await hablar(`${cab} ${partes.join(' ')}${nota} ¿Cuál?`, true);
  if (!esperandoEleccion) return; // ya se eligió tocando la lista
  // Escucha la elección («la primera», «vamos», «la más barata», «nada»).
  await conversar();
}

function elegir(a) {
  let s = a.etiqueta ? ultimos.find((x) => x.etiquetas?.includes(a.etiqueta)) : ultimos[a.indice ?? 0];
  if (!s) s = ultimos[0];
  if (!s) return hablar('No hay nada que elegir.');
  ir(s);
}

function ir(s) {
  esperandoEleccion = false;
  const destino = X.destino(), ruta = X.ruta();
  limpiar();
  const lugar = { nombre: s.titulo, titulo: s.titulo, detalle: s.detalle, coords: s.coords };
  // Con una ruta en marcha, el sitio es una parada y luego se sigue hacia el destino.
  // (delante de las paradas que quedaran, p. ej. las bases de un trayecto).
  if (ruta && destino) X.irA({ ...destino, paradas: [{ nombre: s.titulo, coords: s.coords, hecha: false }, ...(destino.paradas || []).filter((p) => !p.hecha)] });
  else X.irA(lugar);
}

// ───────────────── Lista y marcas en el mapa
function pintar(r, combustible) {
  limpiarMarcas();
  const ul = $('as-lista'); ul.innerHTML = '';
  r.lista.forEach((s, i) => {
    const li = document.createElement('li');
    li.innerHTML = '<span class="etq"></span><b></b><span></span>';
    li.querySelector('.etq').textContent = `${formatoDistancia(s.dist)}${s.precio ? ' · ' + precioTexto(s.precio) : ''}`;
    li.querySelector('b').textContent = `${i + 1}. ${s.titulo}`;
    li.querySelector('span:last-child').textContent = [s.etiquetas?.join(' · ').toUpperCase(), r.z.tipo === 'ruta' && s.desvio > 150 ? `desvío ${formatoDistancia(s.desvio)}` : null, s.detalle]
      .filter(Boolean).join(' · ');
    li.onclick = () => { voz.callar(); parar(); ir(s); };
    ul.appendChild(li);
    const el = document.createElement('div'); el.className = 'marca-sitio'; el.textContent = i + 1;
    marcas.push(new maplibregl.Marker({ element: el }).setLngLat(s.coords).addTo(X.map));
  });
  const zonaTxt = r.z.tipo === 'ruta' ? `en la ruta (hasta ${formatoDistancia(r.z.margen)} de desvío)` : `a menos de ${formatoDistancia(r.z.radio)}`;
  const hora = r.fechaPrecios ? new Date(r.fechaPrecios).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : '';
  $('as-nota').textContent = r.precios
    ? `${r.comparadas} gasolineras comparadas ${zonaTxt}. Precios de ${COMBUSTIBLES[combustible].nombre} del Ministerio (descargados a las ${hora}). «Mejor opción» = precio de 40 litros más los kilómetros de desvío.`
    : !r.precios && a_es_gas(r) ? 'Sin precios del Ministerio: ordenadas por cercanía. Datos: © OpenStreetMap.' : 'Datos: © OpenStreetMap.';
}
const a_es_gas = (r) => r.cat === 'gasolinera';
function limpiarMarcas() { marcas.forEach((m) => m.remove()); marcas = []; }
function limpiar() { limpiarMarcas(); ultimos = []; esperandoEleccion = false; const ul = $('as-lista'); if (ul) ul.innerHTML = ''; }
export function cerrar() { parar(); limpiar(); ponerEstado(''); }
