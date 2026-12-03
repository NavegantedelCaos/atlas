// ATLAS · recorridos → notas de Cortex, ordenadas por usuario y fecha:
//   Recorridos/<USUARIO>/<AAAA>/<AAAA-MM>/<AAAA-MM-DD HHMM — Desde → Hasta>.md (+ .gpx y .svg)
//   Recorridos/<USUARIO>/<AAAA>/<AAAA-MM>/<AAAA-MM-DD>.md   ← diario del día (se rehace con cada recorrido)
import { readFile, writeFile, readdir, mkdir, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { frontmatter } from './capas.mjs';
import { codigo } from './usuarios.mjs';

export const CARPETA = 'Recorridos';
const dos = (n) => String(n).padStart(2, '0');
export const fechaLocal = (t) => { const d = new Date(t); return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`; };
const horaLocal = (t) => { const d = new Date(t); return `${dos(d.getHours())}:${dos(d.getMinutes())}`; };
const isoLocal = (t) => `${fechaLocal(t)}T${horaLocal(t)}`;
const limpio = (s) => String(s || '').replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
const yaml = (s) => JSON.stringify(String(s ?? ''));
const coma = (n) => String(n ?? 0).replace('.', ',');

export class ErrorUsuario extends Error {}

export function crearRecorridos(cortex, usuarios) {
  const DESTINO = path.join(cortex, CARPETA);
  const carpetaDe = (usuario, t) => { const f = fechaLocal(t); return path.join(DESTINO, usuario, f.slice(0, 4), f.slice(0, 7)); };
  const rel = (p) => path.relative(cortex, p).split(path.sep).join('/');

  async function notasDe(dir) {
    let fs = []; try { fs = await readdir(dir); } catch { return []; }
    const r = [];
    for (const f of fs) {
      if (!f.endsWith('.md')) continue;
      const texto = await readFile(path.join(dir, f), 'utf8').catch(() => '');
      const fm = frontmatter(texto);
      if (fm.tipo === 'recorrido') r.push({ archivo: f, fm });
    }
    return r;
  }

  // ¿Quién conducía? El móvil manda su usuario; los móviles antiguos no, y van al predeterminado.
  async function quien(v) {
    if (v.usuario == null || v.usuario === '') return usuarios.buscar(await usuarios.predeterminado());
    const u = await usuarios.buscar(v.usuario);
    if (!u) throw new ErrorUsuario(`El usuario ${codigo(v.usuario) || v.usuario} no está dado de alta en el PC`);
    if (!u.activo) throw new ErrorUsuario(`El usuario ${u.id} está dado de baja`);
    return u;
  }

  async function guardar(v) {
    if (!v?.id || !/^atlas-\d{14}$/.test(v.id) || !Array.isArray(v.puntos) || v.puntos.length < 2 || !Number.isFinite(v.inicio)) throw new Error('Recorrido no válido');
    const u = await quien(v);
    const dir = carpetaDe(u.id, v.inicio);
    const ya = (await notasDe(dir)).find((n) => n.fm.id === v.id);
    if (ya) return rel(path.join(dir, ya.archivo)); // ya estaba: no se duplica
    await mkdir(dir, { recursive: true });

    const [desde, hasta] = v.lugares || [];
    const titulo = [limpio(desde), limpio(hasta || v.destino)].filter(Boolean).join(' → ') || 'Recorrido';
    const raiz = `${fechaLocal(v.inicio)} ${horaLocal(v.inicio).replace(':', '')} — ${titulo}`;
    let base = raiz;
    for (let i = 2; existsSync(path.join(dir, base + '.md')); i++) base = `${raiz} (${i})`;
    const r = v.resumen || {};

    await writeFile(path.join(dir, base + '.gpx'), gpx(v, titulo), 'utf8');
    await writeFile(path.join(dir, base + '.svg'), svg(v, u.id), 'utf8');

    const radares = (v.radares || []).map((x) =>
      `| ${horaLocal(x.t)} | ${x.max || '?'} | ${x.v} | ${x.max && x.v > x.max ? '⚠️ por encima' : 'bien'} | ${limpio(x.nota) || `${x.lat.toFixed(4)}, ${x.lon.toFixed(4)}`} |`);
    const md = `---
tipo: recorrido
clasificación: INTERNO
compartimento: RECORRIDOS
origen: generado
fuente: ATLAS
id: ${v.id}
usuario: ${u.id}
conductor: ${yaml(u.nombre)}
fecha: ${fechaLocal(v.inicio)}
inicio: ${isoLocal(v.inicio)}
fin: ${isoLocal(v.fin ?? v.inicio)}
desde: ${yaml(desde || '')}
hasta: ${yaml(hasta || '')}
destino_elegido: ${yaml(v.destino || '')}
distancia_km: ${r.km ?? 0}
duración_min: ${r.minutos ?? 0}
velocidad_media_kmh: ${r.vmedia ?? 0}
velocidad_máxima_kmh: ${r.vmax ?? 0}
radares: ${(v.radares || []).length}
tags:
  - recorrido
  - atlas
  - usuario/${u.id}
creado: ${fechaLocal(Date.now())}
---

# ${horaLocal(v.inicio)} · ${titulo}

![[${base}.svg]]

| Dato | Valor |
|---|---|
| Usuario | ${u.id}${u.nombre ? ` · ${u.nombre}` : ''} |
| Día | [[${rel(path.join(dir, fechaLocal(v.inicio)))}\\|${fechaLocal(v.inicio)}]] |
| Salida | ${horaLocal(v.inicio)}${desde ? ` · ${desde}` : ''} |
| Llegada | ${horaLocal(v.fin ?? v.inicio)}${hasta ? ` · ${hasta}` : ''} |
| Distancia | ${coma(r.km)} km |
| Duración | ${r.minutos ?? 0} min |
| Velocidad media (en marcha) | ${r.vmedia ?? 0} km/h |
| Velocidad máxima | ${r.vmax ?? 0} km/h |
| Puntos GPS | ${v.puntos.length} |

## Radares en el recorrido
${radares.length ? `| Hora | Límite | Tu velocidad | Estado | Radar |\n|---|---|---|---|---|\n${radares.join('\n')}` : 'Ninguno avisado.'}

## Archivos
- Traza GPS: [[${base}.gpx]]
`;
    await writeFile(path.join(dir, base + '.md'), md, 'utf8');
    await diario(u, dir, fechaLocal(v.inicio));
    console.log(new Date().toISOString(), 'Recorrido guardado:', u.id, base);
    return rel(path.join(dir, base + '.md'));
  }

  // Nota del día: todos los recorridos de ese usuario en esa fecha, con totales.
  async function diario(u, dir, fecha) {
    const del = (await notasDe(dir)).filter((n) => String(n.fm.fecha) === fecha).sort((a, b) => String(a.fm.inicio).localeCompare(String(b.fm.inicio)));
    const km = del.reduce((s, n) => s + (+n.fm.distancia_km || 0), 0), min = del.reduce((s, n) => s + (+n.fm['duración_min'] || 0), 0);
    const filas = del.map((n) => { const f = n.fm, b = n.archivo.replace(/\.md$/, '');
      return `| ${String(f.inicio).slice(11, 16)}–${String(f.fin).slice(11, 16)} | [[${rel(path.join(dir, b))}\\|${[f.desde, f.hasta || f.destino_elegido].filter(Boolean).join(' → ') || 'Recorrido'}]] | ${coma(f.distancia_km)} | ${f['duración_min'] ?? 0} |`; });
    const d = new Date(fecha + 'T12:00');
    const md = `---
tipo: diario-recorridos
fuente: ATLAS
usuario: ${u.id}
fecha: ${fecha}
recorridos: ${del.length}
distancia_km: ${+km.toFixed(2)}
duración_min: ${min}
tags:
  - recorrido/diario
  - atlas
  - usuario/${u.id}
---

# ${d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · ${u.id}

**${del.length} recorrido(s) · ${coma(+km.toFixed(1))} km · ${min} min al volante**

| Hora | Recorrido | km | min |
|---|---|---|---|
${filas.join('\n')}
`;
    await writeFile(path.join(dir, fecha + '.md'), md, 'utf8');
  }

  // Lista para ONIX: ?usuario=CRV003&desde=2026-12-01&hasta=2026-12-31 (todo opcional).
  async function listar({ usuario = '', desde = '', hasta = '' } = {}) {
    const u = usuario ? codigo(usuario) : '';
    const r = [];
    let usrs = []; try { usrs = (await readdir(DESTINO, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name); } catch {}
    for (const us of usrs) {
      if (u && us !== u) continue;
      for (const anio of await readdir(path.join(DESTINO, us)).catch(() => [])) {
        if (!/^\d{4}$/.test(anio) || (desde && anio < desde.slice(0, 4)) || (hasta && anio > hasta.slice(0, 4))) continue;
        for (const mes of await readdir(path.join(DESTINO, us, anio)).catch(() => [])) {
          if (!/^\d{4}-\d{2}$/.test(mes) || (desde && mes < desde.slice(0, 7)) || (hasta && mes > hasta.slice(0, 7))) continue;
          const dir = path.join(DESTINO, us, anio, mes);
          for (const n of await notasDe(dir)) {
            const f = n.fm, fecha = String(f.fecha);
            if ((desde && fecha < desde) || (hasta && fecha > hasta)) continue;
            const b = n.archivo.replace(/\.md$/, '');
            r.push({ id: f.id, usuario: f.usuario || us, fecha, inicio: f.inicio, fin: f.fin, desde: f.desde, hasta: f.hasta || f.destino_elegido,
              km: +f.distancia_km || 0, minutos: +f['duración_min'] || 0, vmedia: +f.velocidad_media_kmh || 0, vmax: +f['velocidad_máxima_kmh'] || 0,
              radares: +f.radares || 0, nota: rel(path.join(dir, n.archivo)), gpx: existsSync(path.join(dir, b + '.gpx')) ? rel(path.join(dir, b + '.gpx')) : null });
          }
        }
      }
    }
    return r.sort((a, b) => String(b.inicio).localeCompare(String(a.inicio)));
  }

  // Versiones hasta la 0.15 guardaban todo suelto en Recorridos/. Se pasan al usuario predeterminado.
  async function ordenarAntiguos() {
    const sueltos = await notasDe(DESTINO);
    if (!sueltos.length) return 0;
    const u = await usuarios.buscar(await usuarios.predeterminado());
    const dias = new Map();
    for (const n of sueltos) {
      const fecha = String(n.fm.fecha || n.archivo.slice(0, 10));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) continue;
      const dir = carpetaDe(u.id, new Date(fecha + 'T12:00').getTime());
      await mkdir(dir, { recursive: true });
      const b = n.archivo.replace(/\.md$/, '');
      for (const ext of ['.md', '.gpx', '.svg']) {
        if (!existsSync(path.join(DESTINO, b + ext)) || existsSync(path.join(dir, b + ext))) continue;
        await rename(path.join(DESTINO, b + ext), path.join(dir, b + ext));
        if (ext !== '.md') continue;
        const t = await readFile(path.join(dir, b + ext), 'utf8');
        if (!/\nusuario:/.test(t)) await writeFile(path.join(dir, b + ext), t.replace(/\nfecha: /, `\nusuario: ${u.id}\nconductor: ${yaml(u.nombre)}\nfecha: `), 'utf8');
      }
      dias.set(dir + '|' + fecha, [dir, fecha]);
    }
    for (const [dir, fecha] of dias.values()) await diario(u, dir, fecha);
    console.log(new Date().toISOString(), `Recorridos antiguos ordenados en ${CARPETA}/${u.id}:`, sueltos.length);
    return sueltos.length;
  }

  return { DESTINO, guardar, listar, ordenarAntiguos };
}

function gpx(v, titulo) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const pts = v.puntos.map(([lat, lon, t, kmh]) =>
    `<trkpt lat="${lat}" lon="${lon}"><time>${new Date(t).toISOString()}</time><extensions><speed>${(kmh / 3.6).toFixed(2)}</speed></extensions></trkpt>`).join('\n');
  const wpt = (v.radares || []).map((x) => `<wpt lat="${x.lat}" lon="${x.lon}"><name>Radar ${x.max || ''}</name><time>${new Date(x.t).toISOString()}</time></wpt>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="ATLAS" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><name>${esc(titulo)}</name><time>${new Date(v.inicio).toISOString()}</time></metadata>
${wpt}
<trk><name>${esc(titulo)}</name><trkseg>
${pts}
</trkseg></trk>
</gpx>
`;
}

// Mapa esquemático de la traza (SVG, estética ATLAS). No depende de ningún servicio.
function svg(v, usuario = '') {
  const W = 720, H = 400, M = 34;
  const lats = v.puntos.map((p) => p[0]), lons = v.puntos.map((p) => p[1]);
  const k = Math.cos(((Math.min(...lats) + Math.max(...lats)) / 2) * Math.PI / 180);
  const x0 = Math.min(...lons) * k, x1 = Math.max(...lons) * k, y0 = Math.min(...lats), y1 = Math.max(...lats);
  const esc = Math.min((W - 2 * M) / (x1 - x0 || 1e-6), (H - 2 * M) / (y1 - y0 || 1e-6));
  const ox = (W - (x1 - x0) * esc) / 2, oy = (H - (y1 - y0) * esc) / 2;
  const P = (lat, lon) => [(ox + (lon * k - x0) * esc).toFixed(1), (H - oy - (lat - y0) * esc).toFixed(1)];
  const traza = v.puntos.map((p) => P(p[0], p[1]).join(',')).join(' ');
  const [sx, sy] = P(v.puntos[0][0], v.puntos[0][1]);
  const ult = v.puntos[v.puntos.length - 1];
  const [ex, ey] = P(ult[0], ult[1]);
  const rad = (v.radares || []).map((x) => { const [a, b] = P(x.lat, x.lon); return `<circle cx="${a}" cy="${b}" r="5" fill="#000" stroke="#ffb000" stroke-width="1.6"/>`; }).join('');
  const rejilla = Array.from({ length: 9 }, (_, i) => `<line x1="${(W / 8) * i}" y1="0" x2="${(W / 8) * i}" y2="${H}"/>`).join('')
    + Array.from({ length: 5 }, (_, i) => `<line x1="0" y1="${(H / 4) * i}" x2="${W}" y2="${(H / 4) * i}"/>`).join('');
  const r = v.resumen || {};
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="Consolas, monospace">
<rect width="${W}" height="${H}" fill="#040605"/>
<g stroke="#122018" stroke-width="1">${rejilla}</g>
<polyline points="${traza}" fill="none" stroke="#04170b" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/>
<polyline points="${traza}" fill="none" stroke="#2ee07a" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>
${rad}
<rect x="${sx - 5}" y="${sy - 5}" width="10" height="10" fill="#040605" stroke="#d9f5e2" stroke-width="2"/>
<circle cx="${ex}" cy="${ey}" r="7" fill="#040605" stroke="#2ee07a" stroke-width="2.5"/>
<g fill="#5f7a68" font-size="11" letter-spacing="2">
<text x="14" y="22">ATLAS${usuario ? ' · ' + usuario : ''} · ${fechaLocal(v.inicio)} ${horaLocal(v.inicio)}–${horaLocal(v.fin)}</text>
<text x="${W - 14}" y="22" text-anchor="end">${String(r.km ?? 0).replace('.', ',')} KM · ${r.minutos ?? 0} MIN · ${(v.radares || []).length} RADARES</text>
</g>
<path d="M2 14V2h12M${W - 14} ${H - 2}h12V${H - 14}" fill="none" stroke="#2ee07a" stroke-width="1.5"/>
</svg>
`;
}
