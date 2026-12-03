// ATLAS · tiempo (Open-Meteo: gratis, sin clave). Previsión de un punto y texto hablado para ATLAS 02,
// y viento actual de una rejilla de puntos para la capa de viento.
import { HttpNativo } from './nativo.js';

const API = 'https://api.open-meteo.com/v1/forecast';

// Descarga JSON: en la app, por HTTP nativo (sin depender de CORS); en el navegador, fetch.
export async function pedirJson(url, espera = 15000) {
  if (HttpNativo) {
    const r = await HttpNativo.get({ url, headers: { Accept: 'application/json' }, connectTimeout: espera, readTimeout: espera });
    if (r.status !== 200) throw new Error('HTTP ' + r.status);
    return typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  }
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), espera);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

// Descarga texto (CSV, XML): en la app, por HTTP nativo; en el navegador, fetch.
export async function pedirTexto(url, espera = 30000) {
  if (HttpNativo) {
    const r = await HttpNativo.get({ url, responseType: 'text', connectTimeout: espera, readTimeout: espera * 2 });
    if (r.status !== 200) throw new Error('HTTP ' + r.status);
    return typeof r.data === 'string' ? r.data : JSON.stringify(r.data);
  }
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), espera * 2);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}

// Códigos WMO del tiempo → texto en español.
const CIELO = {
  0: 'despejado', 1: 'casi despejado', 2: 'nubes y claros', 3: 'cubierto', 45: 'niebla', 48: 'niebla con escarcha',
  51: 'llovizna débil', 53: 'llovizna', 55: 'llovizna intensa', 56: 'llovizna helada', 57: 'llovizna helada intensa',
  61: 'lluvia débil', 63: 'lluvia', 65: 'lluvia fuerte', 66: 'lluvia helada', 67: 'lluvia helada fuerte',
  71: 'nieve débil', 73: 'nieve', 75: 'nieve fuerte', 77: 'granizo fino', 80: 'chubascos débiles', 81: 'chubascos', 82: 'chubascos fuertes',
  85: 'chubascos de nieve', 86: 'chubascos de nieve fuertes', 95: 'tormenta', 96: 'tormenta con granizo', 99: 'tormenta fuerte con granizo',
};
export const cielo = (c) => CIELO[c] ?? 'tiempo variable';
const PUNTOS = ['norte', 'noreste', 'este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste'];
export const deDonde = (grados) => PUNTOS[Math.round(((grados % 360) + 360) % 360 / 45) % 8];

const cache = new Map();
// Previsión de 7 días + horaria para un punto [lon, lat]. Se guarda 20 minutos.
export async function prevision([lon, lat]) {
  const k = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const c = cache.get(k);
  if (c && Date.now() - c.t < 20 * 60e3) return c.d;
  const url = `${API}?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&timezone=auto&forecast_days=7&wind_speed_unit=kmh`
    + '&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation'
    + '&hourly=precipitation_probability,precipitation,weather_code'
    + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant';
  const d = await pedirJson(url);
  cache.set(k, { t: Date.now(), d });
  return d;
}

// Viento actual en una lista de puntos (una sola petición).
export async function vientoEn(puntos) {
  const lat = puntos.map((p) => p[1].toFixed(2)).join(','), lon = puntos.map((p) => p[0].toFixed(2)).join(',');
  const d = await pedirJson(`${API}?latitude=${lat}&longitude=${lon}&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=kmh`);
  return (Array.isArray(d) ? d : [d]).map((x, i) => ({ coords: puntos[i], vel: x.current?.wind_speed_10m, dir: x.current?.wind_direction_10m, racha: x.current?.wind_gusts_10m }));
}

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const n = (x) => Math.round(x);
const grados = (x) => `${n(x)} ${Math.abs(n(x)) === 1 ? 'grado' : 'grados'}`;

// Frase hablada con la previsión de un día (0 = hoy) para «lugar».
export function textoPrevision(d, dia = 0, lugar = '') {
  const D = d.daily; if (!D?.time?.length) return 'No tengo la previsión.';
  const i = Math.min(Math.max(0, dia), D.time.length - 1);
  const fecha = new Date(D.time[i] + 'T12:00');
  const cuando = i === 0 ? 'hoy' : i === 1 ? 'mañana' : i === 2 ? 'pasado mañana' : `el ${DIAS[fecha.getDay()]}`;
  const partes = [];
  if (i === 0 && d.current) {
    partes.push(`Ahora ${grados(d.current.temperature_2m)}, ${cielo(d.current.weather_code)}.`);
  }
  partes.push(`${lugar ? lugar + ', ' : ''}${cuando}: ${cielo(D.weather_code[i])}, entre ${n(D.temperature_2m_min[i])} y ${grados(D.temperature_2m_max[i])}.`);
  const prob = D.precipitation_probability_max?.[i];
  if (prob != null) partes.push(prob >= 15 ? `Probabilidad de lluvia, ${n(prob)} por ciento${D.precipitation_sum[i] >= 1 ? `, unos ${n(D.precipitation_sum[i])} litros` : ''}.` : 'Sin lluvia.');
  // Hoy: a qué hora empieza la lluvia, si va a llover.
  if (i === 0 && d.hourly?.time) {
    const ahora = Date.now();
    const h = d.hourly.time.findIndex((t, k) => new Date(t).getTime() > ahora && new Date(t).getTime() < ahora + 12 * 3600e3 && d.hourly.precipitation_probability[k] >= 50);
    if (h >= 0) partes.push(`Lluvia probable a partir de las ${new Date(d.hourly.time[h]).getHours()}.`);
  }
  const v = D.wind_speed_10m_max?.[i], r = D.wind_gusts_10m_max?.[i];
  if (v != null) partes.push(v >= 15 ? `Viento del ${deDonde(D.wind_direction_10m_dominant[i])}, ${n(v)} kilómetros por hora${r >= 50 ? `, rachas de ${n(r)}` : ''}.` : 'Viento flojo.');
  return partes.join(' ');
}
