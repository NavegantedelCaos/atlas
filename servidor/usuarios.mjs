// ATLAS · usuarios. Cada recorrido lleva el código de quien conducía (por ejemplo CRV003).
// La lista vive en Cortex (ATLAS/usuarios.json) y solo se cambia desde el propio PC (ONIX).
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';

export const INICIAL = { id: 'CRV003', nombre: 'Oscar' };
const FORMA = /^[A-Z0-9][A-Z0-9_-]{1,19}$/;

// «crv 003» → «CRV003». Devuelve '' si no vale como código.
export function codigo(s) {
  const c = String(s ?? '').toUpperCase().replace(/\s+/g, '');
  return FORMA.test(c) ? c : '';
}

function normalizar(datos) {
  const vistos = new Set(), usuarios = [];
  for (const u of Array.isArray(datos?.usuarios) ? datos.usuarios : []) {
    const id = codigo(u?.id);
    if (!id || vistos.has(id)) continue;
    vistos.add(id);
    usuarios.push({ id, nombre: String(u.nombre ?? '').trim().slice(0, 60), activo: u.activo !== false, alta: String(u.alta || '').slice(0, 10) });
  }
  if (!usuarios.length) usuarios.push({ ...INICIAL, activo: true, alta: new Date().toISOString().slice(0, 10) });
  return { version: 1, usuarios };
}

export function crearUsuarios(cortex) {
  const archivo = path.join(cortex, 'ATLAS', 'usuarios.json');

  async function guardar(d) {
    const limpio = normalizar(d);
    await mkdir(path.dirname(archivo), { recursive: true });
    const tmp = archivo + '.tmp';
    await writeFile(tmp, JSON.stringify(limpio, null, 2) + '\n', 'utf8');
    await rename(tmp, archivo);
    return limpio;
  }
  async function leer() {
    try { return normalizar(JSON.parse(await readFile(archivo, 'utf8'))); }
    catch (e) { if (e.code === 'ENOENT') return guardar({}); throw new Error('usuarios.json no se puede leer: ' + e.message); }
  }
  const lista = async () => (await leer()).usuarios;
  // El primero de la lista es a quien se asignan los recorridos de móviles antiguos que no mandan usuario.
  const predeterminado = async () => (await lista())[0].id;
  async function buscar(id) { return (await lista()).find((u) => u.id === codigo(id)) || null; }

  // Alta o cambio de nombre / estado. {id, nombre?, activo?}
  async function poner(u) {
    const id = codigo(u?.id);
    if (!id) throw new Error('Código de usuario no válido: letras y números, de 2 a 20 (por ejemplo CRV003)');
    const d = await leer();
    const ya = d.usuarios.find((x) => x.id === id);
    if (ya) { if (u.nombre != null) ya.nombre = String(u.nombre); if (u.activo != null) ya.activo = !!u.activo; }
    else d.usuarios.push({ id, nombre: String(u.nombre ?? ''), activo: u.activo !== false, alta: new Date().toISOString().slice(0, 10) });
    return (await guardar(d)).usuarios;
  }

  return { archivo, lista, predeterminado, buscar, poner };
}
