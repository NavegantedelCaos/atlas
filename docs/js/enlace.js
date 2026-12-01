// Destino a partir de lo que comparten otras apps: enlaces de Google Maps (largos y cortos), geo:,
// google.navigation:, coordenadas sueltas o un nombre/dirección. Sin dependencias del navegador
// salvo resolver(), que sigue las redirecciones de los enlaces cortos.

const URL_RE = /(https?:\/\/[^\s<>"']+|geo:[^\s<>"']+|google\.navigation:[^\s<>"']+)/i;
const num = '(-?\\d{1,3}(?:\\.\\d+)?)';

const valida = (lat, lon) => isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
const par = (lat, lon) => (valida(+lat, +lon) ? [+lon, +lat] : null);

function decodificar(s) {
  try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; }
}

// Coordenadas [lon, lat] dentro de un enlace o texto, o null.
export function coordenadas(texto) {
  const t = decodificar(texto);
  const patrones = [
    new RegExp(`!3d${num}!4d${num}`),                                     // punto exacto de un sitio en Maps
    new RegExp(`(?:[?&](?:q|query|daddr|destination|ll|center|sll)=|google\\.navigation:q=|geo:[^?]*\\?q=)(?:loc:)?${num}\\s*,\\s*${num}`, 'i'),
    new RegExp(`^geo:${num}\\s*,\\s*${num}`, 'i'),
    new RegExp(`@${num},${num}`),                                         // centro del mapa
    new RegExp(`^\\s*${num}\\s*,\\s*${num}\\s*$`, 'm'),                    // «40.41, -3.70» suelto
  ];
  for (const re of patrones) {
    const m = t.match(re);
    if (m) { const c = par(m[1], m[2]); if (c) return c; }
  }
  return null;
}

// Nombre o dirección que trae el enlace (para buscarlo si no hay coordenadas), o ''.
export function consulta(enlace) {
  const t = enlace.trim();
  let m = t.match(/^geo:[^?]*\?q=([^&]+)/i) || t.match(/^google\.navigation:q=([^&]+)/i)
    || t.match(/[?&](?:q|query|daddr|destination)=([^&]+)/i);
  if (m) return decodificar(m[1]).replace(/\([^)]*\)\s*$/, (x) => '').trim() || etiqueta(t);
  m = t.match(/\/maps\/(?:place|search)\/([^/@?]+)/i);
  if (m) return decodificar(m[1]).trim();
  return '';
}

// «geo:…?q=40.4,-3.7(Casa de Pepe)» → «Casa de Pepe».
export function etiqueta(enlace) {
  const m = decodificar(enlace).match(/\(([^)]+)\)\s*$/);
  return m ? m[1].trim() : '';
}

const esCorto = (u) => /^https?:\/\/(maps\.app\.goo\.gl|goo\.gl)\//i.test(u);

// Analiza el texto compartido. Devuelve { coords, nombre, busqueda, corto }.
export function analizar(texto) {
  const t = String(texto || '').trim();
  // Un geo:/google.navigation: suelto puede traer espacios en la etiqueta: se toma entero.
  const enlace = /^(geo|google\.navigation):/i.test(t) && !t.includes('\n') ? t : (t.match(URL_RE) || [])[1] || '';
  const lineas = enlace === t ? [] : t.split(/\n+/).map((l) => l.trim()).filter((l) => l && !URL_RE.test(l));
  const coords = coordenadas(enlace || t);
  const busqueda = (enlace && consulta(enlace)) || lineas.join(', ');
  let nombre = etiqueta(enlace) || lineas[0] || busqueda || '';
  if (coordenadas(nombre) || /^-?\d+(\.\d+)?\s*,/.test(nombre)) nombre = 'Punto compartido';
  return { coords, nombre: nombre.slice(0, 80), busqueda, corto: !coords && enlace && esCorto(enlace) ? enlace : null };
}

// Sigue un enlace corto (maps.app.goo.gl) hasta la dirección larga de Google Maps.
// En la app Android usa el HTTP nativo (sin CORS); en el navegador normalmente no se puede.
export async function resolver(url, http) {
  if (!http) return null;
  try {
    const r = await http.request({ url, method: 'GET', headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) ATLAS' } });
    const final = r.url || '';
    // Si la página trae las coordenadas en el HTML, también sirven.
    const cuerpo = typeof r.data === 'string' ? r.data.slice(0, 400000) : '';
    const enCuerpo = cuerpo.match(/(?:!3d-?\d+\.\d+!4d-?\d+\.\d+|@-?\d+\.\d+,-?\d+\.\d+|center=-?\d+\.\d+%2C-?\d+\.\d+)/);
    return final + (enCuerpo ? ' ' + enCuerpo[0].replace('%2C', ',') : '');
  } catch { return null; }
}
