// ATLAS · servidor del PC. Recibe los recorridos del móvil y los escribe como notas en Cortex.
// También sirve la app (carpeta docs) para probarla en el PC o por Tailscale.
// Uso: node servidor/servidor.mjs   (sin dependencias)
import http from 'node:http';
import { readFile, writeFile, readdir, mkdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { CARPETA, nombreBase, archivos, validar } from '../docs/js/nota.mjs';

const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUERTO = +(process.env.ATLAS_PUERTO || 4949);
const CORTEX = process.env.ATLAS_CORTEX || path.join(os.homedir(), 'Documents', 'CORTEX');
const DESTINO = path.join(CORTEX, CARPETA);
const WEB = path.join(RAIZ, 'docs');
const ORIGENES = [/^https:\/\/navegantedelcaos\.github\.io$/, /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/, /\.ts\.net(:\d+)?$/, /^https?:\/\/192\.168\./];

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };

function cabecerasCors(req, res) {
  const o = req.headers.origin;
  if (o && ORIGENES.some((r) => r.test(o))) {
    res.setHeader('Access-Control-Allow-Origin', o);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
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
    if (url.pathname === '/api/estado') return json(res, 200, { ok: true, nombre: 'ATLAS', version: '0.1.0', carpeta: CARPETA });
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
  validar(v);
  const ya = await buscarExistente(v.id);
  if (ya) return `${CARPETA}/${ya}`; // ya estaba: no se duplica
  await mkdir(DESTINO, { recursive: true });
  const raiz = nombreBase(v);
  let base = raiz;
  for (let i = 2; existsSync(path.join(DESTINO, base + '.md')); i++) base = `${raiz} (${i})`;
  const a = archivos(v, base);
  await writeFile(path.join(DESTINO, base + '.gpx'), a.gpx, 'utf8');
  await writeFile(path.join(DESTINO, base + '.svg'), a.svg, 'utf8');
  await writeFile(path.join(DESTINO, base + '.md'), a.md, 'utf8');
  console.log(new Date().toISOString(), 'Recorrido guardado:', base);
  return `${CARPETA}/${base}.md`;
}

servidor.listen(PUERTO, () => {
  console.log(`ATLAS · servidor en http://localhost:${PUERTO}`);
  console.log(`Recorridos → ${DESTINO}`);
});
