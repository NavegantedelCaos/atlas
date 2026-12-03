// Rutas con OSRM (OpenStreetMap) e instrucciones en español.
import { distancia, proyectar } from './geo.js';

// Servidores OSRM con perfil de COCHE (respeta sentidos únicos, giros prohibidos y accesos).
// Primero el de FOSSGIS (el que usa openstreetmap.org, datos al día); si falla, el de demostración.
const SERVIDORES = [
  'https://routing.openstreetmap.de/routed-car/route/v1/driving/',
  'https://router.project-osrm.org/route/v1/driving/',
];
// Perfil A PIE (aceras, calles peatonales, escaleras y parques; sin sentidos únicos). Mismo servidor de FOSSGIS.
const SERVIDORES_PIE = ['https://routing.openstreetmap.de/routed-foot/route/v1/driving/'];

export async function calcularRuta(desde, hasta, rumboActual = null, perfil = 'coche') {
  const pie = perfil === 'pie';
  // hasta: un punto [lon, lat] o una lista de puntos (paradas intermedias y destino final).
  const destinos = Array.isArray(hasta[0]) ? hasta : [hasta];
  const coords = [desde, ...destinos].map((c) => `${c[0].toFixed(6)},${c[1].toFixed(6)}`).join(';');
  const resto = ';unlimited'.repeat(destinos.length);
  // radiuses: el inicio se ajusta a una calle cercana (≤ 35 m) para no engancharse a otra paralela.
  let consulta = pie
    ? `?overview=full&geometries=geojson&steps=true&alternatives=false&radiuses=60${resto}`
    : `?overview=full&geometries=geojson&steps=true&alternatives=false&continue_straight=true&radiuses=35${resto}`;
  // El rumbo hace que la ruta salga en el sentido en que circulas (sin mandarte a contramano ni a dar la vuelta).
  // A pie no hace falta: puedes darte la vuelta donde quieras.
  if (rumboActual != null && !pie) consulta += `&bearings=${Math.round(rumboActual)},45${';'.repeat(destinos.length)}`;
  let ultimo = null;
  for (const base of pie ? SERVIDORES_PIE : SERVIDORES) {
    try {
      let r = await fetch(base + coords + consulta);
      // Si con el rumbo o el radio no encuentra calle, se repite sin ellos.
      if (r.status === 400) r = await fetch(base + coords + '?overview=full&geometries=geojson&steps=true&alternatives=false&continue_straight=true');
      if (!r.ok) { ultimo = new Error('El servidor de rutas no responde (' + r.status + ')'); continue; }
      const j = await r.json();
      if (j.code !== 'Ok' || !j.routes?.length) { ultimo = new Error(pie ? 'No hay ruta a pie hasta ese punto' : 'No hay ruta por carretera hasta ese punto'); continue; }
      return prepararRuta(j.routes[0]);
    } catch (e) { ultimo = new Error('Sin conexión con el servidor de rutas'); }
  }
  throw ultimo;
}

// Número de salida en una rotonda cuando OSRM no lo da (rotondas pequeñas: «roundabout turn»).
// En esas, la rotonda entera es un solo cruce: se cuentan los brazos por los que se puede salir,
// girando por la derecha (sentido antihorario) desde el brazo por el que entras hasta el de salida.
export function salidaRotonda(s) {
  const x = s.intersections?.[0];
  if (x?.bearings?.length > 2 && x.in != null && x.out != null) {
    const entrada = x.bearings[x.in];
    const giro = (b) => ((entrada - b) % 360 + 360) % 360; // 0…360 hacia la derecha
    const objetivo = giro(x.bearings[x.out]);
    const n = x.bearings.filter((b, i) => i !== x.in && (x.entry?.[i] ?? true) && giro(b) > 0 && giro(b) <= objetivo).length;
    if (n >= 1) return n;
  }
  // Sin datos del cruce: rotonda de cuatro brazos.
  const mod = s.maneuver.modifier || 'straight';
  return /uturn/.test(mod) ? 4 : /sharp left/.test(mod) ? 4 : /left/.test(mod) ? 3 : /right/.test(mod) ? 1 : 2;
}

function prepararRuta(ruta) {
  const coords = ruta.geometry.coordinates;
  const acum = [0];
  for (let i = 1; i < coords.length; i++) acum.push(acum[i - 1] + distancia(coords[i - 1], coords[i]));
  // Con paradas hay un tramo (leg) por parada: la llegada a cada parada intermedia queda marcada como «parada».
  const ultimoTramo = ruta.legs.length - 1;
  const pasos = ruta.legs.flatMap((l, t) => l.steps.map((s) => ({ ...s, tramo: t })));
  let inicio = 0;
  const lista = pasos.map((s) => {
    const m = s.maneuver;
    if (/^(roundabout|rotary|roundabout turn)$/.test(m.type) && !m.exit) m.exit = salidaRotonda(s);
    // Lo que no es una maniobra real no se muestra ni se anuncia: cambios de nombre, «sigue recto»
    // y la salida de una rotonda (la salida ya se dijo al entrar: «Rotonda. Segunda salida»).
    const recto = [undefined, 'straight'].includes(m.modifier);
    const menor = m.type === 'exit roundabout' || m.type === 'exit rotary'
      || ((m.type === 'new name' || m.type === 'continue' || m.type === 'notification') && (recto || /slight/.test(m.modifier)))
      || (recto && ['turn', 'fork', 'merge', 'end of road'].includes(m.type))
      || (recto && m.type === 'roundabout turn' && !m.exit)
      || (m.type === 'depart' && s.tramo > 0); // la salida tras una parada no es una maniobra
    const parada = m.type === 'arrive' && s.tramo < ultimoTramo ? s.tramo : null;
    const p = { ...s, inicio, menor, parada, texto: parada != null ? 'Llegas a la parada' : instruccion(s), via: s.ref || s.name || '' };
    inicio += s.distance;
    return p;
  });
  // Ajusta las distancias de los pasos al largo real de la geometría.
  const escala = acum[acum.length - 1] / (inicio || 1);
  lista.forEach((p) => { p.inicio *= escala; p.distance *= escala; });
  return { coords, acum, total: acum[acum.length - 1], duracion: ruta.duration, pasos: lista, indice: 0 };
}

// Coloca la posición sobre la ruta. Devuelve progreso, desvío y paso siguiente.
export function progreso(ruta, pos) {
  const { coords, acum } = ruta;
  let mejor = { d: Infinity };
  const desde = Math.max(0, ruta.indice - 10), hasta = Math.min(coords.length - 1, ruta.indice + 400);
  for (let i = desde; i < hasta; i++) {
    const pr = proyectar(pos, coords[i], coords[i + 1]);
    if (pr.d < mejor.d) mejor = { ...pr, i };
  }
  if (mejor.d > 200) { // perdido: busca en toda la ruta
    for (let i = 0; i < coords.length - 1; i++) {
      const pr = proyectar(pos, coords[i], coords[i + 1]);
      if (pr.d < mejor.d) mejor = { ...pr, i };
    }
  }
  ruta.indice = mejor.i;
  const recorrido = acum[mejor.i] + (acum[mejor.i + 1] - acum[mejor.i]) * mejor.t;
  let k = ruta.pasos.findIndex((p) => p.inicio > recorrido + 1 && !p.menor);
  if (k === -1) k = ruta.pasos.length - 1;
  const siguiente = ruta.pasos[k];
  let j = k + 1; while (ruta.pasos[j]?.menor) j++;
  const restante = ruta.total - recorrido;
  return {
    desvio: mejor.d, recorrido, restante, paso: siguiente, indicePaso: k,
    hastaManiobra: Math.max(0, siguiente.inicio - recorrido),
    despues: ruta.pasos[j] || null,
    segundosRestantes: ruta.duracion * (restante / ruta.total),
    punto: mejor.punto,
  };
}

const LADO = {
  uturn: 'da la vuelta', 'sharp right': 'gira bruscamente a la derecha', right: 'gira a la derecha',
  'slight right': 'gira ligeramente a la derecha', straight: 'sigue recto', 'slight left': 'gira ligeramente a la izquierda',
  left: 'gira a la izquierda', 'sharp left': 'gira bruscamente a la izquierda',
};
const MANTENTE = { right: 'mantente a la derecha', 'slight right': 'mantente a la derecha', left: 'mantente a la izquierda', 'slight left': 'mantente a la izquierda' };
const ORD = ['', 'primera', 'segunda', 'tercera', 'cuarta', 'quinta', 'sexta', 'séptima', 'octava'];

export function instruccion(s) {
  const m = s.maneuver, mod = m.modifier || 'straight';
  const via = s.ref && s.name ? `${s.name} (${s.ref})` : (s.ref || s.name || '');
  const por = via ? ` por ${via}` : '';
  const hacia = s.destinations ? ` hacia ${s.destinations.split(':').pop().split(',')[0].trim()}` : '';
  switch (m.type) {
    case 'depart': return `Sal${por}`;
    case 'arrive': return 'Has llegado a tu destino';
    case 'roundabout': case 'rotary': {
      const n = m.exit; return `En la rotonda, toma la ${ORD[n] || n + 'ª'} salida${por}`;
    }
    case 'exit roundabout': case 'exit rotary': return `Sal de la rotonda${por}`;
    case 'roundabout turn': return m.exit ? `En la rotonda, toma la ${ORD[m.exit] || m.exit + 'ª'} salida${por}` : `En la rotonda, ${LADO[mod] || 'continúa'}${por}`;
    case 'off ramp': return `Toma la salida${s.exits ? ' ' + s.exits.split(';')[0] : ''}${hacia || por}`;
    case 'on ramp': return `Incorpórate${por}${hacia}`;
    case 'fork': return `${cap(MANTENTE[mod] || 'mantente en el carril central')}${hacia || por}`;
    case 'merge': return `Incorpórate${por}`;
    case 'end of road': return `Al final de la vía, ${LADO[mod] || 'continúa'}${por}`;
    case 'continue': case 'new name':
      return mod === 'straight' ? `Continúa${por}` : `${cap(LADO[mod])}${por}`;
    default: return `${cap(LADO[mod] || 'continúa')}${por}`;
  }
}
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);

// Icono de maniobra (SVG en línea, trazo fino).
export function iconoManiobra(s) {
  if (!s) return '';
  const t = s.maneuver.type, m = s.maneuver.modifier || 'straight';
  let path = 'M32 56 V12 M20 24 L32 12 L44 24'; // recto
  const giro = { right: 90, 'sharp right': 135, 'slight right': 45, left: -90, 'sharp left': -135, 'slight left': -45, uturn: 180 }[m];
  if (t === 'arrive') path = 'M32 58 V30 M32 30 m-10 0 a10 10 0 1 0 20 0 a10 10 0 1 0 -20 0';
  else if (t === 'roundabout' || t === 'rotary' || t === 'roundabout turn') {
    const n = s.maneuver.exit || 1;
    return `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="square"><circle cx="32" cy="30" r="11"/><path d="M32 60 V41 M40 22 L53 9 M43 9 H53 V19"/><text x="32" y="35" fill="currentColor" stroke="none" font-size="14" font-family="Barlow Condensed, sans-serif" font-weight="700" text-anchor="middle">${n}</text></svg>`;
  }
  else if (m === 'uturn') path = 'M40 56 V24 a10 10 0 0 0 -20 0 V40 M12 32 L20 40 L28 32';
  else if (giro) {
    const der = giro > 0, a = Math.abs(giro);
    const ex = der ? 54 : 10, ey = a === 45 ? 14 : a === 90 ? 26 : 42;
    const mx = 32, my = 32;
    path = `M32 58 V${my} Q32 ${ey} ${der ? mx + 10 : mx - 10} ${ey} L${ex} ${ey} M${der ? ex - 10 : ex + 10} ${ey - 10} L${ex} ${ey} L${der ? ex - 10 : ex + 10} ${ey + 10}`;
    if (a === 45) path = `M28 58 V36 L${der ? 48 : 16} 16 M${der ? 36 : 28} 16 H${der ? 48 : 16} V28`;
  }
  return `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="square" stroke-linejoin="miter"><path d="${path}"/></svg>`;
}
