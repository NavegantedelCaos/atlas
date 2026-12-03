// ATLAS · sistema de capas. Cada capa se registra aquí con su grupo, su nombre y cómo encenderse y
// apagarse; el menú CAPAS (botón de la pila de hojas) las lista y recuerda cuáles dejaste encendidas.
// Al cambiar de paleta (táctico / nocturno) MapLibre borra el estilo: las capas encendidas se reponen solas.
//
// Para añadir una capa nueva (topográfica, tráfico aéreo, marítimo, conflictos…):
//   registrar({ id, grupo, nombre, nota, encender(ctx), apagar(ctx), reponer(ctx), info(ctx) })
// ctx = { map, A, modo, paleta, aviso, decir, alerta, pos, ruta, debajo }

import { PALETAS } from '../mapa.js';

const capas = new Map();
const PROXIMAMENTE = [
  ['TÁCTICAS', 'Topográfica 3D · Tráfico aéreo · Tráfico marítimo · Infraestructuras críticas'],
  ['SITUACIÓN', 'Conflictos · Manifestaciones · Cámaras de tráfico · Incendios y terremotos'],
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
export function mostrarInfo(titulo, texto) {
  const el = $('capa-info'); if (!el) return;
  el.querySelector('b').textContent = titulo;
  el.querySelector('p').textContent = texto;
  el.classList.remove('oculto');
  el.onclick = () => el.classList.add('oculto');
}
