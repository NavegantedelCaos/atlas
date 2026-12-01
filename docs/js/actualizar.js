// Botón ACTUALIZAR: busca la última versión publicada y, en la app Android, descarga el APK y abre
// el instalador (se instala encima, sin perder datos). En la web basta con recargar.
// Fuentes por orden: un repositorio público solo con las descargas (para cuando el código sea privado)
// y el repositorio de la app. Se usa la que tenga la versión más nueva.
import { Actualizar } from './nativo.js';

const FUENTES = ['NavegantedelCaos/atlas-descargas', 'NavegantedelCaos/atlas'];

// «v0.9.0.18» → { nombre: '0.9.0.18', codigo: 18 }
export function leerEtiqueta(tag) {
  const m = /^v?(\d+\.\d+\.\d+)\.(\d+)$/.exec(tag || '');
  return m ? { nombre: `${m[1]}.${m[2]}`, codigo: +m[2] } : null;
}

async function ultimaDe(repo) {
  const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
  if (!r.ok) return null;
  const j = await r.json();
  const v = leerEtiqueta(j.tag_name);
  const apk = (j.assets || []).find((a) => a.name === 'ATLAS.apk');
  return v && apk ? { ...v, url: apk.browser_download_url } : null;
}

// Última versión publicada, o null si no se puede consultar.
export async function ultima() {
  const todas = await Promise.all(FUENTES.map((f) => ultimaDe(f).catch(() => null)));
  return todas.filter(Boolean).sort((a, b) => b.codigo - a.codigo)[0] || null;
}

// Versión instalada (solo en la app Android).
export async function instalada() {
  if (!Actualizar) return null;
  try { return await Actualizar.version(); } catch { return null; }
}

// ¿Hay una versión más nueva? Devuelve { instalada, ultima, nueva }.
export async function comprobar() {
  const [yo, ult] = await Promise.all([instalada(), ultima()]);
  return { instalada: yo, ultima: ult, nueva: !!(yo && ult && ult.codigo > yo.codigo) };
}

// Descarga e instala. progreso(pct) recibe 0…100 mientras baja.
export async function instalar(version, progreso = () => {}) {
  if (!Actualizar) throw new Error('Solo en la app Android');
  const escucha = await Actualizar.addListener('progreso', (e) => progreso(e.porcentaje));
  try { await Actualizar.instalar({ url: version.url }); } finally { escucha.remove(); }
}
