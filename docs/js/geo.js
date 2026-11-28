// Cálculos geográficos básicos (sin dependencias).
const R = 6371008.8;
const rad = (g) => (g * Math.PI) / 180;
const grad = (r) => (r * 180) / Math.PI;

export function distancia(a, b) { // a, b = [lon, lat] → metros
  const dLat = rad(b[1] - a[1]), dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function rumbo(a, b) { // grados 0–360 de a hacia b
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return (grad(Math.atan2(y, x)) + 360) % 360;
}

export const difAngulo = (a, b) => { const d = Math.abs(((a - b) % 360 + 540) % 360 - 180); return d; };

// Proyección de p sobre el segmento ab (aproximación plana local). Devuelve {d, t, punto}.
export function proyectar(p, a, b) {
  const k = Math.cos(rad(p[1]));
  const ax = a[0] * k, ay = a[1], bx = b[0] * k, by = b[1], px = p[0] * k, py = p[1];
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const punto = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return { d: distancia(p, punto), t, punto };
}

export function formatoDistancia(m) {
  if (m == null || !isFinite(m)) return '—';
  if (m < 950) return `${Math.max(0, Math.round(m / 10) * 10)} m`;
  if (m < 9950) return `${(m / 1000).toFixed(1).replace('.', ',')} km`;
  return `${Math.round(m / 1000)} km`;
}

export function formatoDuracion(s) {
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}

export const hora = (d) => d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

// ¿Es de noche en esta posición? Aproximación NOAA de orto y ocaso (±5 min).
export function esDeNoche(lat, lon, fecha = new Date()) {
  const dia = Math.floor((fecha - new Date(fecha.getFullYear(), 0, 0)) / 864e5);
  const g = (2 * Math.PI / 365) * (dia - 1 + (fecha.getUTCHours() - 12) / 24);
  const eqt = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g);
  const cosH = (Math.cos(rad(90.833)) / (Math.cos(rad(lat)) * Math.cos(decl))) - Math.tan(rad(lat)) * Math.tan(decl);
  if (cosH > 1) return true; if (cosH < -1) return false;
  const H = grad(Math.acos(cosH));
  const orto = 720 - 4 * (lon + H) - eqt, ocaso = 720 - 4 * (lon - H) - eqt; // minutos UTC
  const ahora = fecha.getUTCHours() * 60 + fecha.getUTCMinutes();
  return ahora < orto - 10 || ahora > ocaso + 10;
}
