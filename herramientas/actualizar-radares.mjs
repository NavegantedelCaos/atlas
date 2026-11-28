// Descarga los radares fijos de España de OpenStreetMap y escribe la copia que lleva la app.
// Uso: node herramientas/actualizar-radares.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CONSULTA, compactar } from '../docs/js/radares-nucleo.mjs';

const SERVIDORES = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const destino = fileURLToPath(new URL('../docs/datos/radares-es.json', import.meta.url));

for (const url of SERVIDORES) {
  try {
    process.stdout.write(`Consultando ${url}… `);
    const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: CONSULTA }),
      headers: { 'User-Agent': 'ATLAS-nav/0.1' }, signal: AbortSignal.timeout(180000) });
    if (!r.ok) { console.log(r.status); continue; }
    const j = await r.json();
    const datos = { fecha: new Date().toISOString(), fuente: 'OpenStreetMap (ODbL), highway=speed_camera', r: compactar(j.elements || []) };
    if (datos.r.length < 1000) { console.log(`solo ${datos.r.length}, se descarta`); continue; }
    writeFileSync(destino, JSON.stringify(datos));
    console.log(`${datos.r.length} radares → ${destino}`);
    process.exit(0);
  } catch (e) { console.log('fallo:', e.message); }
}
console.error('Ningún servidor respondió.');
process.exit(1);
