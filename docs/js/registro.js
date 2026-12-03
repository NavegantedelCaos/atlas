// Registro automático de recorridos y envío a Cortex (servidor de ATLAS en el PC).
import { distancia } from './geo.js';
import { guardarViaje, leerViajes, borrarViaje } from './almacen.js';

const ARRANQUE_KMH = 15, ARRANQUE_S = 8, PARADA_MIN = 4;
let actual = null, rapidoDesde = null, ultimoMovimiento = null, sinGuardar = 0, usuario = '';
export const estado = () => actual;
// Código de quien conduce (Ajustes → USUARIO, p. ej. CRV003). Cada recorrido sale con el suyo.
export const codigoUsuario = (s) => String(s ?? '').toUpperCase().replace(/\s+/g, '').replace(/[^A-Z0-9_-]/g, '').slice(0, 20);
export function ponerUsuario(u) { usuario = codigoUsuario(u); if (actual && !actual.usuario) actual.usuario = usuario; }

export async function recuperar() {
  // Si la app se cerró en mitad de un viaje, lo cierra con el último punto.
  const viajes = await leerViajes();
  for (const v of viajes) if (v.estado === 'abierto') {
    const ult = v.puntos[v.puntos.length - 1];
    if (!ult || Date.now() - ult[2] > 10 * 60000) await cerrar(v);
    else { actual = v; ultimoMovimiento = ult[2]; }
  }
}

// Se llama con cada posición del GPS. Devuelve 'inicio' | 'fin' | null.
export async function punto(pos, velocidadMs, t, auto) {
  const kmh = velocidadMs * 3.6;
  if (!actual) {
    if (!auto) return null;
    if (kmh >= ARRANQUE_KMH) { rapidoDesde ??= t; if (t - rapidoDesde >= ARRANQUE_S * 1000) { empezar(t); return 'inicio'; } }
    else rapidoDesde = null;
    return null;
  }
  if (kmh > 4) ultimoMovimiento = t;
  const ult = actual.puntos[actual.puntos.length - 1];
  if (!ult || distancia([ult[1], ult[0]], pos) > 12 || t - ult[2] > 15000) {
    actual.puntos.push([+pos[1].toFixed(6), +pos[0].toFixed(6), t, +kmh.toFixed(1)]);
    if (++sinGuardar >= 15) { sinGuardar = 0; guardarViaje(actual); }
  }
  if (t - ultimoMovimiento > PARADA_MIN * 60000) { await terminar(); return 'fin'; }
  return null;
}

export function empezar(t = Date.now(), destino = null) {
  if (actual) { if (destino) actual.destino = destino; return; }
  actual = { id: 'atlas-' + new Date(t).toISOString().replace(/[-:T]/g, '').slice(0, 14), estado: 'abierto',
    inicio: t, puntos: [], radares: [], destino, usuario };
  ultimoMovimiento = t; rapidoDesde = null;
  guardarViaje(actual);
}

export function anotarRadar(r, velocidadKmh) {
  if (!actual) return;
  actual.radares.push({ t: Date.now(), lat: r.lat, lon: r.lon, max: r.max, nota: r.nota, v: Math.round(velocidadKmh) });
}

export function anotarDestino(destino) { if (actual) actual.destino = destino; }

export async function terminar() {
  if (!actual) return null;
  const v = actual; actual = null; rapidoDesde = null;
  return cerrar(v);
}

async function cerrar(v) {
  // Recorta la parada final y calcula el resumen.
  let fin = v.puntos.length - 1;
  while (fin > 0 && v.puntos[fin][3] < 4) fin--;
  v.puntos = v.puntos.slice(0, fin + 2);
  if (v.puntos.length < 5) { await borrarViaje(v.id); return null; }
  let km = 0, vmax = 0, movimiento = 0;
  for (let i = 1; i < v.puntos.length; i++) {
    const a = v.puntos[i - 1], b = v.puntos[i];
    km += distancia([a[1], a[0]], [b[1], b[0]]) / 1000;
    vmax = Math.max(vmax, b[3]);
    if (b[3] > 4) movimiento += b[2] - a[2];
  }
  v.fin = v.puntos[v.puntos.length - 1][2];
  if (km < 0.3) { await borrarViaje(v.id); return null; }
  v.resumen = { km: +km.toFixed(2), vmax: Math.round(vmax), vmedia: movimiento ? Math.round(km / (movimiento / 3.6e6)) : 0,
    minutos: Math.round((v.fin - v.inicio) / 60000) };
  v.lugares = await Promise.all([nombreLugar(v.puntos[0]), nombreLugar(v.puntos[v.puntos.length - 1])]);
  v.estado = 'pendiente';
  await guardarViaje(v);
  return v;
}

async function nombreLugar(p) {
  try {
    const r = await fetch(`https://photon.komoot.io/reverse?lat=${p[0]}&lon=${p[1]}&limit=1`);
    const f = (await r.json()).features?.[0]?.properties;
    if (!f) return null;
    return [f.name && f.name !== f.city ? f.name : f.street, f.city || f.town || f.village || f.county].filter(Boolean).join(', ');
  } catch { return null; }
}

// Envía a Cortex los viajes pendientes. Devuelve {enviados, pendientes, error}.
export async function sincronizar(pc) {
  const viajes = await leerViajes();
  const pendientes = viajes.filter((v) => v.estado === 'pendiente');
  if (!pc) return { enviados: 0, pendientes: pendientes.length, error: 'sin PC configurado' };
  // Sin usuario no se envía nada: se quedan en el móvil hasta saber de quién son.
  if (pendientes.some((v) => !v.usuario) && !usuario) return { enviados: 0, pendientes: pendientes.length, error: 'sin usuario' };
  let enviados = 0, error = null;
  for (const v of pendientes) {
    try {
      if (!v.usuario) { v.usuario = usuario; await guardarViaje(v); } // grabados antes de poner el usuario
      const r = await fetch(pc.replace(/\/$/, '') + '/api/recorridos', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v) });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || 'El PC respondió ' + r.status);
      const j = await r.json();
      v.estado = 'enviado'; v.nota = j.nota; v.enviado = Date.now();
      await guardarViaje(v); enviados++;
    } catch (e) { error = e.message; break; }
  }
  // Limpieza: borra del móvil lo ya enviado hace más de 60 días.
  for (const v of viajes) if (v.estado === 'enviado' && Date.now() - v.enviado > 60 * 864e5) await borrarViaje(v.id);
  return { enviados, pendientes: pendientes.length - enviados, error };
}

// Borra del móvil un recorrido (por ejemplo, uno de prueba) para que no se envíe.
export const borrar = (id) => borrarViaje(id);

export async function listaViajes() {
  return (await leerViajes()).filter((v) => v.estado !== 'abierto').sort((a, b) => b.inicio - a.inicio);
}
