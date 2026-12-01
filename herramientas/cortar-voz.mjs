// Corta una grabación con las frases de herramientas/frases-radio.txt (en orden, separadas por silencios)
// en un MP3 por frase, con filtro de radio (banda telefónica, compresión y saturación), y escribe
// docs/voz/radio/lista.json. Necesita ffmpeg.
// Uso: node herramientas/cortar-voz.mjs grabacion.mp3 [--silencio=-35] [--pausa=0.7] [--tempo=0.82]
// --tempo < 1 habla más despacio sin cambiar el tono.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CLIPS } from '../docs/js/voz-clips.mjs';

const args = process.argv.slice(2);
const entrada = args.find((a) => !a.startsWith('--'));
const opcion = (n, d) => +(args.find((a) => a.startsWith(`--${n}=`))?.split('=')[1] ?? d);
if (!entrada) { console.error('Uso: node herramientas/cortar-voz.mjs grabacion.mp3'); process.exit(1); }
const umbral = opcion('silencio', -35), pausa = opcion('pausa', 0.7), tempo = opcion('tempo', 0.82);
const destino = fileURLToPath(new URL('../docs/voz/radio/', import.meta.url));
const frases = readFileSync(new URL('frases-radio.txt', import.meta.url), 'utf8').trim().split('\n');
if (frases.length !== CLIPS.length) throw new Error('frases-radio.txt y CLIPS no coinciden');

// 1. Tramos con voz (lo que queda entre silencios).
const log = execFileSync('sh', ['-c', `ffmpeg -hide_banner -nostats -i "$0" -af silencedetect=noise=${umbral}dB:d=${pausa} -f null - 2>&1`, entrada], { encoding: 'utf8' });
const total = +log.match(/Duration: (\d+):(\d+):([\d.]+)/).slice(1).reduce((a, x, i) => a + x * [3600, 60, 1][i], 0);
const inicios = [...log.matchAll(/silence_start: ([\d.]+)/g)].map((m) => +m[1]);
const finales = [...log.matchAll(/silence_end: ([\d.]+)/g)].map((m) => +m[1]);
const tramos = [];
let desde = inicios[0] === 0 || inicios[0] < 0.05 ? null : 0;
const eventos = [...inicios.map((t) => [t, 'ini']), ...finales.map((t) => [t, 'fin'])].sort((a, b) => a[0] - b[0]);
for (const [t, tipo] of eventos) {
  if (tipo === 'ini' && desde != null) { if (t - desde > 0.15) tramos.push([desde, t]); desde = null; }
  if (tipo === 'fin') desde = t;
}
if (desde != null && total - desde > 0.15) tramos.push([desde, total]);

console.log(`${tramos.length} tramos de voz (se esperan ${CLIPS.length}).`);
if (tramos.length !== CLIPS.length) {
  tramos.forEach(([a, b], i) => console.log(`  ${String(i + 1).padStart(2)}  ${a.toFixed(2)}–${b.toFixed(2)} s`));
  console.error('No coincide el número de frases: ajusta --silencio o --pausa, o revisa la grabación.');
  process.exit(2);
}

// 2. Un MP3 por frase con filtro de radio.
const RADIO = [
  `atempo=${tempo}`,
  'highpass=f=320', 'lowpass=f=3300', 'highpass=f=320', 'lowpass=f=3300',
  'acompressor=threshold=0.08:ratio=9:attack=3:release=60:makeup=4',
  'asoftclip=type=tanh', 'volume=1.4', 'alimiter=limit=0.9',
].join(',');
mkdirSync(destino, { recursive: true });
tramos.forEach(([a, b], i) => {
  const ini = Math.max(0, a - 0.06), dur = b - ini + 0.1;
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', ini.toFixed(3), '-t', dur.toFixed(3), '-i', entrada,
    '-af', RADIO, '-ac', '1', '-ar', '22050', '-b:a', '48k', destino + CLIPS[i] + '.mp3']);
  console.log(`  ${CLIPS[i].padEnd(12)} ${frases[i]}`);
});
writeFileSync(destino + 'lista.json', JSON.stringify({ fecha: new Date().toISOString(), frases: CLIPS }, null, 1));
console.log(`Listo: ${CLIPS.length} frases en ${destino}`);
