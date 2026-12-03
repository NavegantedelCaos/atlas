// ATLAS · servidor del PC. Recibe los recorridos del móvil y los escribe como notas en Cortex.
// También sirve la app (carpeta docs) para probarla en el PC o por Tailscale.
// Uso: node servidor/servidor.mjs   (sin dependencias)
import http from 'node:http';
import { readFile, writeFile, readdir, mkdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { crearCapas } from './capas.mjs';

const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUERTO = +(process.env.ATLAS_PUERTO || 4949);
const CORTEX = process.env.ATLAS_CORTEX || path.join(os.homedir(), 'Documents', 'CORTEX');
const CARPETA = 'Recorridos';
const DESTINO = path.join(CORTEX, CARPETA);
const WEB = path.join(RAIZ, 'docs');
const capas = crearCapas(CORTEX);
const VERSION = JSON.parse(await readFile(path.join(RAIZ, 'package.json'), 'utf8').catch(() => '{}')).version || '0';
const ORIGENES = [/^https:\/\/navegantedelcaos\.github\.io$/, /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/, /\.ts\.net(:\d+)?$/, /^https?:\/\/192\.168\./];

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };

function cabecerasCors(req, res) {
  const o = req.headers.origin;
  if (o && ORIGENES.some((r) => r.test(o))) {
    res.setHeader('Access-Control-Allow-Origin', o);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
}
const json = (res, codigo, obj) => { res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };

const servidor = http.createServer(async (req, res) => {
  cabecerasCors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/estado') return json(res, 200, { ok: true, nombre: 'ATLAS', version: VERSION, carpeta: CARPETA, cortex: CORTEX, capas: capas.archivoConfig });
    // Posición en vivo del móvil: el móvil la manda (también por Tailscale); solo el propio PC (ONIX) la lee.
    if (url.pathname === '/api/posicion' && req.method === 'POST') {
      guardarPosicion(JSON.parse(await leerCuerpo(req)));
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/posicion' && req.method === 'GET') {
      if (!soloEsteEquipo(req)) return json(res, 403, { ok: false, error: 'La posición solo se consulta desde este PC' });
      const limite = Date.now() - 12 * 3600e3;
      return json(res, 200, { ok: true, posiciones: [...posiciones.values()].filter((p) => p.recibido > limite) });
    }
    // Capas de información: el móvil pide /api/capas (con los datos); ONIX lee y guarda /api/capas/config.
    if (url.pathname === '/api/capas' && req.method === 'GET') return json(res, 200, { ok: true, ...(await capas.paraMovil()) });
    if (url.pathname === '/api/capas/config' && req.method === 'GET') return json(res, 200, { ok: true, config: await capas.leerConfig(), ...(await capas.resumen()) });
    if (url.pathname === '/api/capas/config' && (req.method === 'PUT' || req.method === 'POST')) {
      if (!soloEsteEquipo(req)) return json(res, 403, { ok: false, error: 'Las capas solo se cambian desde este PC (ONIX)' });
      const config = await capas.guardarConfig(JSON.parse(await leerCuerpo(req)));
      console.log(new Date().toISOString(), 'Capas guardadas:', config.propias.length, 'propias');
      return json(res, 200, { ok: true, config, ...(await capas.resumen()) });
    }
    if (url.pathname === '/api/recorridos' && req.method === 'POST') {
      const cuerpo = await leerCuerpo(req);
      const nota = await guardarRecorrido(JSON.parse(cuerpo));
      return json(res, 200, { ok: true, nota });
    }
    return servirEstatico(url.pathname, res);
  } catch (e) {
    console.error(new Date().toISOString(), e);
    return json(res, 500, { ok: false, error: e.message });
  }
});

// Última posición de cada móvil (en memoria: no se guarda en disco).
const posiciones = new Map();
function guardarPosicion(p) {
  const n = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const lat = n(p?.lat), lon = n(p?.lon);
  if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error('Posición no válida');
  const usuario = String(p.usuario || '').replace(/[^\w.-]/g, '').slice(0, 40);
  const previa = posiciones.get(usuario);
  const coords = (c) => (Array.isArray(c) && c.length >= 2 && c.every(Number.isFinite) ? [c[0], c[1]] : null);
  let ruta = previa?.ruta ?? null;
  if ('ruta' in p) ruta = Array.isArray(p.ruta) ? p.ruta.slice(0, 2000).map(coords).filter(Boolean) : null;
  posiciones.set(usuario, {
    usuario, lat, lon, kmh: n(p.kmh) ?? 0, rumbo: n(p.rumbo), precision: n(p.precision), aPie: !!p.aPie,
    t: n(p.t) ?? Date.now(), recibido: Date.now(), ruta,
    destino: p.destino && coords(p.destino.coords) ? { nombre: String(p.destino.nombre || '').slice(0, 80), coords: coords(p.destino.coords) } : null,
  });
}

// Cambiar la configuración solo desde el propio PC (ONIX), no desde la red ni desde Tailscale.
function soloEsteEquipo(req) {
  const ip = req.socket.remoteAddress || '';
  const local = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  return local && !req.headers['x-forwarded-for'] && !req.headers['tailscale-user-login'];
}

function leerCuerpo(req) {
  return new Promise((ok, mal) => {
    let t = 0; const trozos = [];
    req.on('data', (c) => { t += c.length; if (t > 20e6) { mal(new Error('Recorrido demasiado grande')); req.destroy(); } else trozos.push(c); });
    req.on('end', () => ok(Buffer.concat(trozos).toString('utf8')));
    req.on('error', mal);
  });
}

async function servirEstatico(ruta, res) {
  let p = path.normalize(path.join(WEB, decodeURIComponent(ruta)));
  if (!p.startsWith(WEB)) { res.writeHead(403); return res.end(); }
  try { if ((await stat(p)).isDirectory()) p = path.join(p, 'index.html'); } catch { res.writeHead(404); return res.end('No encontrado'); }
  res.writeHead(200, { 'Content-Type': TIPOS[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  res.end(await readFile(p));
}

// ───────────────── Recorridos → notas de Cortex
const dos = (n) => String(n).padStart(2, '0');
const fechaLocal = (t) => { const d = new Date(t); return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`; };
const horaLocal = (t) => { const d = new Date(t); return `${dos(d.getHours())}:${dos(d.getMinutes())}`; };
const isoLocal = (t) => `${fechaLocal(t)}T${horaLocal(t)}`;
const limpio = (s) => String(s || '').replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
const yaml = (s) => JSON.stringify(String(s ?? ''));

async function buscarExistente(id) {
  if (!existsSync(DESTINO)) return null;
  for (const f of await readdir(DESTINO)) {
    if (!f.endsWith('.md')) continue;
    const t = await readFile(path.join(DESTINO, f), 'utf8');
    if (t.includes(`\nid: ${id}\n`)) return f;
  }
  return null;
}

async function guardarRecorrido(v) {
  if (!v?.id || !/^atlas-\d{14}$/.test(v.id) || !Array.isArray(v.puntos) || v.puntos.length < 2) throw new Error('Recorrido no válido');
  const ya = await buscarExistente(v.id);
  if (ya) return `${CARPETA}/${ya}`; // ya estaba: no se duplica
  await mkdir(DESTINO, { recursive: true });

  const [desde, hasta] = v.lugares || [];
  const titulo = [limpio(desde), limpio(hasta || v.destino)].filter(Boolean).join(' → ') || 'Recorrido';
  const raiz = `${fechaLocal(v.inicio)} ${horaLocal(v.inicio).replace(':', '')} — ${titulo}`;
  let base = raiz;
  for (let i = 2; existsSync(path.join(DESTINO, base + '.md')); i++) base = `${raiz} (${i})`;
  const r = v.resumen || {};

  await writeFile(path.join(DESTINO, base + '.gpx'), gpx(v, titulo), 'utf8');
  await writeFile(path.join(DESTINO, base + '.svg'), svg(v), 'utf8');

  const radares = (v.radares || []).map((x) =>
    `| ${horaLocal(x.t)} | ${x.max || '?'} | ${x.v} | ${x.max && x.v > x.max ? '⚠️ por encima' : 'bien'} | ${limpio(x.nota) || `${x.lat.toFixed(4)}, ${x.lon.toFixed(4)}`} |`);
  const md = `---
tipo: recorrido
clasificación: INTERNO
compartimento: RECORRIDOS
origen: generado
fuente: ATLAS
id: ${v.id}
fecha: ${fechaLocal(v.inicio)}
inicio: ${isoLocal(v.inicio)}
fin: ${isoLocal(v.fin)}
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
creado: ${fechaLocal(Date.now())}
---

# ${horaLocal(v.inicio)} · ${titulo}

![[${base}.svg]]

| Dato | Valor |
|---|---|
| Salida | ${horaLocal(v.inicio)}${desde ? ` · ${desde}` : ''} |
| Llegada | ${horaLocal(v.fin)}${hasta ? ` · ${hasta}` : ''} |
| Distancia | ${String(r.km ?? 0).replace('.', ',')} km |
| Duración | ${r.minutos ?? 0} min |
| Velocidad media (en marcha) | ${r.vmedia ?? 0} km/h |
| Velocidad máxima | ${r.vmax ?? 0} km/h |
| Puntos GPS | ${v.puntos.length} |

## Radares en el recorrido
${radares.length ? `| Hora | Límite | Tu velocidad | Estado | Radar |\n|---|---|---|---|---|\n${radares.join('\n')}` : 'Ninguno avisado.'}

## Archivos
- Traza GPS: [[${base}.gpx]]
`;
  await writeFile(path.join(DESTINO, base + '.md'), md, 'utf8');
  console.log(new Date().toISOString(), 'Recorrido guardado:', base);
  return `${CARPETA}/${base}.md`;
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
function svg(v) {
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
<text x="14" y="22">ATLAS · ${fechaLocal(v.inicio)} ${horaLocal(v.inicio)}–${horaLocal(v.fin)}</text>
<text x="${W - 14}" y="22" text-anchor="end">${String(r.km ?? 0).replace('.', ',')} KM · ${r.minutos ?? 0} MIN · ${(v.radares || []).length} RADARES</text>
</g>
<path d="M2 14V2h12M${W - 14} ${H - 2}h12V${H - 14}" fill="none" stroke="#2ee07a" stroke-width="1.5"/>
</svg>
`;
}

servidor.listen(PUERTO, () => {
  console.log(`ATLAS · servidor en http://localhost:${PUERTO}`);
  console.log(`Recorridos → ${DESTINO}`);
  console.log(`Capas → ${capas.archivoConfig}`);
});
