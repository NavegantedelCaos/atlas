// ATLAS · servidor del PC. Recibe los recorridos del móvil y los escribe como notas en Cortex.
// También sirve la app (carpeta docs) para probarla en el PC o por Tailscale.
// Uso: node servidor/servidor.mjs   (sin dependencias)
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { crearCapas } from './capas.mjs';
import { crearUsuarios } from './usuarios.mjs';
import { crearRecorridos, CARPETA, ErrorUsuario } from './recorridos.mjs';

const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUERTO = +(process.env.ATLAS_PUERTO || 4949);
const CORTEX = process.env.ATLAS_CORTEX || path.join(os.homedir(), 'Documents', 'CORTEX');
const WEB = path.join(RAIZ, 'docs');
const capas = crearCapas(CORTEX);
const usuarios = crearUsuarios(CORTEX);
const recorridos = crearRecorridos(CORTEX, usuarios);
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
    if (url.pathname === '/api/estado') return json(res, 200, { ok: true, nombre: 'ATLAS', version: VERSION, carpeta: CARPETA, cortex: CORTEX, capas: capas.archivoConfig, usuarios: usuarios.archivo });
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
    // Usuarios: el móvil los consulta para elegir el suyo; altas y cambios solo desde este PC (ONIX).
    if (url.pathname === '/api/usuarios' && req.method === 'GET') {
      const lista = (await usuarios.lista()).filter((u) => u.activo || soloEsteEquipo(req));
      return json(res, 200, { ok: true, usuarios: lista.map((u) => (soloEsteEquipo(req) ? u : { id: u.id, nombre: u.nombre })) });
    }
    if (url.pathname === '/api/usuarios' && (req.method === 'POST' || req.method === 'PUT')) {
      if (!soloEsteEquipo(req)) return json(res, 403, { ok: false, error: 'Los usuarios solo se dan de alta desde este PC (ONIX)' });
      return json(res, 200, { ok: true, usuarios: await usuarios.poner(JSON.parse(await leerCuerpo(req))) });
    }
    // Lista de recorridos por usuario y fecha (para ONIX): ?usuario=CRV003&desde=AAAA-MM-DD&hasta=AAAA-MM-DD
    if (url.pathname === '/api/recorridos' && req.method === 'GET') {
      if (!soloEsteEquipo(req)) return json(res, 403, { ok: false, error: 'Los recorridos solo se consultan desde este PC' });
      const q = Object.fromEntries(url.searchParams);
      return json(res, 200, { ok: true, recorridos: await recorridos.listar(q) });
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
      try { return json(res, 200, { ok: true, nota: await recorridos.guardar(JSON.parse(cuerpo)) }); }
      catch (e) { if (e instanceof ErrorUsuario) return json(res, 403, { ok: false, error: e.message }); throw e; }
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

await recorridos.ordenarAntiguos().catch((e) => console.error('No se pudieron ordenar los recorridos antiguos:', e.message));
servidor.listen(PUERTO, () => {
  console.log(`ATLAS · servidor en http://localhost:${PUERTO}`);
  console.log(`Recorridos → ${path.join(recorridos.DESTINO, '<usuario>', '<año>', '<año-mes>')}`);
  console.log(`Usuarios → ${usuarios.archivo}`);
  console.log(`Capas → ${capas.archivoConfig}`);
});
