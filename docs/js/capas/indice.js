// ATLAS · sistema de capas. Cada capa se registra aquí con su grupo, su nombre y cómo encenderse y
// apagarse; el menú CAPAS (botón de la pila de hojas) las lista y recuerda cuáles dejaste encendidas.
// Al cambiar de paleta (táctico / nocturno) MapLibre borra el estilo: las capas encendidas se reponen solas.
//
// Para añadir una capa nueva (topográfica, tráfico aéreo, marítimo, conflictos…):
//   registrar({ id, grupo, nombre, nota, encender(ctx), apagar(ctx), reponer(ctx), info(ctx) })
// ctx = { map, A, modo, paleta, aviso, decir, alerta, pos, ruta, debajo }

import { PALETAS } from '../mapa.js';
import { proyectar, distancia } from '../geo.js';

const capas = new Map();
const PROXIMAMENTE = [
  ['TÁCTICAS', 'Topográfica 3D · Tráfico aéreo · Tráfico marítimo · Infraestructuras críticas'],
  ['SITUACIÓN', 'Conflictos · Manifestaciones · Interferencias GPS'],
];
let X = null; // { map, A, guardarAjustes, aviso, modo(), pos(), ruta(), decir, alerta }

const $ = (id) => document.getElementById(id);

export function registrar(def) { capas.set(def.id, { grupo: 'OTRAS', ...def }); }

// Contexto que recibe cada capa.
function ctx() {
  const modo = X.modo();
  return {
    map: X.map, A: X.A, modo, paleta: PALETAS[modo] || PALETAS.tactico, aviso: X.aviso, decir: X.decir, alerta: X.alerta,
    pos: X.pos, ruta: X.ruta, guardarAjustes: X.guardarAjustes, repintarMenu: pintarMenu,
    // Las capas de información van por debajo de la ruta y del rastro, para no taparlos.
    debajo: () => ['rastro', 'ruta-borde', 'ruta'].find((id) => X.map.getLayer(id)),
  };
}

export const activa = (id) => !!X?.A.capas?.[id];

export async function poner(id, encendida) {
  const c = capas.get(id); if (!c) return;
  // Capas excluyentes (p. ej. los fondos de satélite): al encender una se apagan las demás del grupo.
  if (encendida && c.excluye) for (const o of capas.values()) if (o.id !== id && o.excluye === c.excluye && activa(o.id)) await poner(o.id, false);
  X.A.capas = { ...(X.A.capas || {}), [id]: encendida };
  X.guardarAjustes(X.A);
  try { encendida ? await c.encender?.(ctx()) : await c.apagar?.(ctx()); }
  catch (e) { console.warn('Capa', id, e); X.aviso(`${c.nombre}: ${e.message || e}`); }
  pintarMenu();
}

export function iniciar(contexto) {
  X = contexto;
  if (!X.A.capas) { X.A.capas = {}; X.guardarAjustes(X.A); }
  // Tras cambiar de estilo (paleta), se vuelven a poner las capas encendidas.
  X.map.on('style.load', () => {
    for (const c of capas.values()) if (activa(c.id)) { try { (c.reponer || c.encender)?.(ctx()); } catch (e) { console.warn(e); } }
  });
  const arrancar = () => { for (const c of capas.values()) if (activa(c.id)) poner(c.id, true); for (const c of capas.values()) c.siempre?.(ctx()); };
  X.map.isStyleLoaded() ? arrancar() : X.map.once('load', arrancar);
  $('b-capas').onclick = () => { X.abrirPanel('p-capas'); pintarMenu(); };
}

export function pintarMenu() {
  const ul = $('capas-lista'); if (!ul || !X) return;
  ul.innerHTML = '';
  const grupos = [...new Set([...capas.values()].map((c) => c.grupo))];
  for (const g of grupos) {
    const cab = document.createElement('li'); cab.className = 'capas-grupo'; cab.textContent = g; ul.appendChild(cab);
    for (const c of capas.values()) {
      if (c.grupo !== g) continue;
      const li = document.createElement('li'); li.className = 'capa' + (activa(c.id) ? ' activa' : '');
      li.innerHTML = '<span class="interr"><i></i></span><div><b></b><span></span></div>';
      li.querySelector('b').textContent = c.nombre;
      li.querySelector('div span').textContent = (activa(c.id) && c.info?.(ctx())) || c.nota || '';
      li.onclick = () => poner(c.id, !activa(c.id));
      ul.appendChild(li);
    }
  }
  for (const [g, t] of PROXIMAMENTE) {
    const cab = document.createElement('li'); cab.className = 'capas-grupo'; cab.textContent = g + ' · PRÓXIMAMENTE'; ul.appendChild(cab);
    const li = document.createElement('li'); li.className = 'capa pronto'; li.innerHTML = '<div><span></span></div>';
    li.querySelector('span').textContent = t; ul.appendChild(li);
  }
}

// Ficha que sale al tocar un elemento de una capa (se cierra tocándola).
export function mostrarInfo(titulo, texto, imagen = null) {
  const el = $('capa-info'); if (!el) return;
  el.querySelector('b').textContent = titulo;
  el.querySelector('p').textContent = texto;
  const img = el.querySelector('img');
  if (imagen) { img.src = imagen; img.classList.remove('oculto'); } else { img.removeAttribute('src'); img.classList.add('oculto'); }
  el.classList.remove('oculto');
  el.onclick = () => el.classList.add('oculto');
}

// Puntos que quedan por delante en la ruta, a menos de «margen» metros de ella.
// Devuelve [{ item, dist }] con la distancia por carretera desde donde estás, de cerca a lejos.
export function porDelante(ruta, pos, items, coordsDe, margen = 150, maxKm = 300) {
  const c = ruta?.coords; if (!c?.length || !pos) return [];
  let i0 = 0, dmin = Infinity;
  const paso0 = Math.max(1, Math.floor(c.length / 3000));
  for (let i = 0; i < c.length; i += paso0) { const d = (c[i][0] - pos[0]) ** 2 + (c[i][1] - pos[1]) ** 2; if (d < dmin) { dmin = d; i0 = i; } }
  const acum = ruta.acum || [];
  const base = acum[i0] || 0;
  // Tramos de la ruta por delante (hasta maxKm), con su caja para descartar rápido.
  const paso = Math.max(1, Math.floor((c.length - i0) / 2500));
  const tramos = [];
  for (let i = i0; i < c.length - 1; i += paso) {
    const j = Math.min(c.length - 1, i + paso), a = c[i], b = c[j];
    if (acum[i] - base > maxKm * 1000) break;
    tramos.push({ a, b, i, j, w: Math.min(a[0], b[0]), e: Math.max(a[0], b[0]), s: Math.min(a[1], b[1]), n: Math.max(a[1], b[1]) });
  }
  if (!tramos.length) return [];
  const g = margen / 111000 * 1.5, gx = g / Math.cos(pos[1] * Math.PI / 180);
  const W = Math.min(...tramos.map((t) => t.w)) - gx, E = Math.max(...tramos.map((t) => t.e)) + gx;
  const S = Math.min(...tramos.map((t) => t.s)) - g, N = Math.max(...tramos.map((t) => t.n)) + g;
  const salida = [];
  for (const it of items) {
    const p = coordsDe(it); if (!p || p[0] < W || p[0] > E || p[1] < S || p[1] > N) continue;
    for (const t of tramos) {
      if (p[0] < t.w - gx || p[0] > t.e + gx || p[1] < t.s - g || p[1] > t.n + g) continue;
      const pr = proyectar(p, t.a, t.b);
      if (pr.d <= margen) {
        const desde = (acum[t.i] ?? 0) - base + distancia(t.a, pr.punto);
        salida.push({ item: it, dist: Math.max(0, desde) });
        break;
      }
    }
  }
  return salida.sort((a, b) => a.dist - b.dist);
}

// Alertas ya dichas (para no repetir), guardadas en el móvil hasta que caducan.
const DICHAS = 'atlas-alertas-dichas';
export function yaDicha(id) { try { return !!JSON.parse(localStorage.getItem(DICHAS) || '{}')[id]; } catch { return false; } }
export function apuntarDicha(id, hasta = Date.now() + 12 * 3600e3) {
  try {
    const d = JSON.parse(localStorage.getItem(DICHAS) || '{}'), ahora = Date.now();
    for (const k in d) if (d[k] < ahora) delete d[k];
    d[id] = hasta; localStorage.setItem(DICHAS, JSON.stringify(d));
  } catch {}
}
export const kmHablados = (m) => m < 950 ? `${Math.round(m / 100) * 100} metros` : `${Math.round(m / 1000)} kilómetros`;
