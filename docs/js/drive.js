// Envío de recorridos a Google Drive con la cuenta Google del móvil (sin PC ni Tailscale).
// En Drive se crea la carpeta «ATLAS Recorridos»; Google Drive para escritorio la trae al PC y
// de ahí a Cortex/Recorridos. Permiso mínimo (drive.file): ATLAS solo ve los archivos que crea.
import { kvLeer, kvGuardar } from './almacen.js';
import { archivos, nombreBase } from './nota.mjs';

// ID de cliente OAuth (tipo «Aplicación web») del proyecto de Google Cloud de ATLAS.
// Se puede cambiar en Ajustes sin tocar el código.
export const CLIENTE_PRED = '';
export const NOMBRE_CARPETA = 'ATLAS Recorridos';
const ALCANCE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const SUBIDA = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name';

let token = null, caduca = 0;
export const conectado = () => !!token && Date.now() < caduca - 60000;

export function cargarGoogle() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((ok, mal) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = () => ok(); s.onerror = () => mal(new Error('No se pudo cargar el acceso de Google (¿sin conexión?)'));
    document.head.appendChild(s);
  });
}

// Pide permiso a la cuenta Google. La primera vez sale la ventana de Google para elegir la
// cuenta y aceptar; después es un instante. El navegador solo deja abrirla tras un toque,
// por eso sin toque (interactivo = false) solo se usa el permiso que ya esté vigente (1 h).
export async function permiso(clienteId, interactivo) {
  if (conectado()) return token;
  if (!interactivo) throw new Error('toca CORTEX para enviar con tu cuenta Google');
  if (!clienteId) throw new Error('falta el ID de cliente de Google (Ajustes)');
  await cargarGoogle();
  const pista = await kvLeer('google-cuenta').catch(() => null);
  return new Promise((ok, mal) => {
    const cliente = google.accounts.oauth2.initTokenClient({
      client_id: clienteId, scope: ALCANCE, hint: pista || undefined,
      callback: (r) => {
        if (r.error) return mal(new Error('Google: ' + (r.error_description || r.error)));
        token = r.access_token; caduca = Date.now() + (+r.expires_in || 3600) * 1000;
        ok(token);
      },
      error_callback: (e) => mal(new Error(e?.type === 'popup_closed' ? 'se cerró la ventana de Google' : 'Google no respondió (' + (e?.type || 'error') + ')')),
    });
    cliente.requestAccessToken({ prompt: pista ? '' : 'select_account' });
  });
}

export function desconectar() {
  if (token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(token, () => {});
  token = null; caduca = 0;
  kvGuardar('google-cuenta', null).catch(() => {});
  kvGuardar('drive-carpeta', null).catch(() => {});
}

async function api(url, opciones = {}) {
  const r = await fetch(url, { ...opciones, headers: { Authorization: 'Bearer ' + token, ...(opciones.headers || {}) } });
  if (r.status === 401) { token = null; throw new Error('el permiso de Google caducó; toca CORTEX para renovarlo'); }
  if (!r.ok) throw new Error('Drive respondió ' + r.status);
  return r.json();
}
const q = (s) => encodeURIComponent(s);

// Cuenta conectada (para mostrarla en Ajustes y como pista la próxima vez).
export async function cuenta() {
  const j = await api(`${API}/about?fields=user(emailAddress)`);
  const email = j.user?.emailAddress || '';
  if (email) kvGuardar('google-cuenta', email).catch(() => {});
  return email;
}

async function carpeta() {
  const guardada = await kvLeer('drive-carpeta').catch(() => null);
  if (guardada) {
    try { const f = await api(`${API}/files/${guardada}?fields=id,trashed`); if (!f.trashed) return f.id; } catch (e) { if (!token) throw e; }
  }
  const busca = await api(`${API}/files?q=${q(`name='${NOMBRE_CARPETA}' and mimeType='application/vnd.google-apps.folder' and trashed=false`)}&fields=files(id)`);
  let id = busca.files?.[0]?.id;
  if (!id) {
    id = (await api(`${API}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: NOMBRE_CARPETA, mimeType: 'application/vnd.google-apps.folder' }) })).id;
  }
  await kvGuardar('drive-carpeta', id);
  return id;
}

function subir(nombre, tipo, texto, padre, idViaje) {
  const corte = 'atlas' + Math.random().toString(36).slice(2);
  const meta = { name: nombre, parents: [padre], mimeType: tipo, appProperties: { atlas: idViaje } };
  const cuerpo = `--${corte}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`
    + `--${corte}\r\nContent-Type: ${tipo}; charset=UTF-8\r\n\r\n${texto}\r\n--${corte}--`;
  return api(SUBIDA, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${corte}` }, body: cuerpo });
}

// Sube un recorrido (nota .md, traza .gpx y mapa .svg). Si se cortó a medias, completa lo que falte
// sin duplicar. Devuelve la ruta de la nota tal como quedará en Cortex.
export async function enviarRecorrido(v) {
  const padre = await carpeta();
  const ya = await api(`${API}/files?q=${q(`appProperties has { key='atlas' and value='${v.id}' } and trashed=false`)}&fields=files(name)`);
  const hay = new Set((ya.files || []).map((f) => f.name));
  const base = nombreBase(v), a = archivos(v, base);
  // La nota va la última: si existe, el recorrido está completo.
  const lista = [[base + '.gpx', 'application/gpx+xml', a.gpx], [base + '.svg', 'image/svg+xml', a.svg], [base + '.md', 'text/markdown', a.md]];
  for (const [nombre, tipo, texto] of lista) if (!hay.has(nombre)) await subir(nombre, tipo, texto, padre, v.id);
  return `Recorridos/${base}.md`;
}
