// Voz de ElevenLabs generada desde el móvil con la clave del usuario (Ajustes › Voz ElevenLabs).
// Cada frase se pide una vez y se guarda en el móvil (IndexedDB): la siguiente vez no gasta cupo
// y suena aunque no haya cobertura. Si falla (sin red, sin cupo, clave mala), voz.js usa la del móvil.
import { kvLeer, kvGuardar } from './almacen.js';

const API = 'https://api.elevenlabs.io/v1/';
let cfg = { clave: '', vozId: '', modelo: 'eleven_multilingual_v2', velocidad: 0.9 };
let bloqueadaHasta = 0; // tras un error de cupo o de clave, no se reintenta durante un rato
const memoria = new Map();

export function configurar(o) { cfg = { ...cfg, ...o }; bloqueadaHasta = 0; }
export const activa = (vozId = cfg.vozId) => !!(cfg.clave && vozId) && Date.now() > bloqueadaHasta;

const claveCache = (texto, vozId) => `el:${vozId}:${cfg.modelo}:${cfg.velocidad}:${texto.trim().toLowerCase()}`;

// Devuelve el MP3 de la frase (ArrayBuffer), de la caché o pidiéndolo a ElevenLabs.
// vozId: otra voz de la cuenta (la de alertas); por defecto, la del asistente.
export async function audio(texto, espera = 7000, vozId = cfg.vozId) {
  const k = claveCache(texto, vozId);
  if (memoria.has(k)) return memoria.get(k).slice(0);
  const guardado = await kvLeer(k).catch(() => null);
  if (guardado) { memoria.set(k, guardado); return guardado.slice(0); }
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), espera);
  let r;
  try {
    r = await fetch(`${API}text-to-speech/${encodeURIComponent(vozId)}?output_format=mp3_44100_64`, {
      method: 'POST', signal: ctl.signal,
      headers: { 'xi-api-key': cfg.clave, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text: texto, model_id: cfg.modelo, language_code: cfg.modelo === 'eleven_multilingual_v2' ? undefined : 'es',
        voice_settings: { stability: 0.55, similarity_boost: 0.8, style: 0.1, use_speaker_boost: true, speed: cfg.velocidad } }),
    });
  } finally { clearTimeout(t); }
  if (!r.ok) {
    let detalle = '';
    try { detalle = JSON.stringify(await r.json()); } catch {}
    if (r.status === 401 || r.status === 403 || /quota|credits/i.test(detalle)) bloqueadaHasta = Date.now() + 30 * 60e3;
    throw new Error(/quota|credits/i.test(detalle) ? 'Sin cupo de ElevenLabs este mes' : explicar(r.status, detalle, 'Text to Speech'));
  }
  const datos = await r.arrayBuffer();
  memoria.set(k, datos);
  kvGuardar(k, datos).catch(() => {});
  return datos.slice(0);
}

// Voces de la cuenta («My voices»: las de la Voice Library hay que añadirlas antes allí).
export async function listarVoces(clave = cfg.clave) {
  const r = await fetch(`${API}voices`, { headers: { 'xi-api-key': clave } });
  if (!r.ok) { let d = ''; try { d = JSON.stringify(await r.json()); } catch {} throw new Error(explicar(r.status, d, 'Voices')); }
  const j = await r.json();
  return (j.voices || []).map((v) => ({ id: v.voice_id, nombre: v.name, detalle: [v.labels?.gender, v.labels?.accent, v.labels?.age, v.category].filter(Boolean).join(' · ') }));
}

// Cupo que queda este mes (caracteres).
export async function cupo(clave = cfg.clave) {
  const r = await fetch(`${API}user/subscription`, { headers: { 'xi-api-key': clave } });
  if (!r.ok) return null;
  const j = await r.json();
  return { usados: j.character_count, limite: j.character_limit };
}

// Traduce el error de ElevenLabs a algo que se pueda arreglar, con el motivo original al final.
function explicar(status, detalle, permiso) {
  const d = detalle || '';
  let msg = `ElevenLabs ${status}`;
  if (/unusual_activity|unusual activity/i.test(d)) msg = 'ElevenLabs ha bloqueado el uso gratis de la API en esta cuenta o red (actividad inusual). Prueba con datos móviles sin VPN o con un plan de pago';
  else if (/missing_permissions|permission/i.test(d)) msg = `A la clave le falta el permiso «${permiso}». En ElevenLabs › API Keys, edita la clave y activa «Text to Speech» y «Voices: Read» (o desactiva «Restrict key»)`;
  else if (/voice_not_found|voice.*not.*found/i.test(d)) msg = 'Esa voz no está en tu cuenta: en la Voice Library pulsa «Add to my voices»';
  else if (/invalid_api_key|api key/i.test(d) || status === 401) msg = 'Clave de ElevenLabs no válida (cópiala entera, empieza por sk_)';
  else if (/paid|subscription|plan|free/i.test(d)) msg = 'Esa voz o modelo no se puede usar con el plan gratis';
  const crudo = d.replace(/[{}"\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
  return crudo ? `${msg}. (${crudo})` : msg;
}
