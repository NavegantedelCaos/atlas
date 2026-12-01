// Recorrido de ATLAS → nota de Cortex (Markdown), traza GPX y mapa SVG.
// Lo usan el móvil (subida a Google Drive) y el servidor del PC. Sin dependencias.

export const CARPETA = 'Recorridos';

const dos = (n) => String(n).padStart(2, '0');
export const fechaLocal = (t) => { const d = new Date(t); return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`; };
export const horaLocal = (t) => { const d = new Date(t); return `${dos(d.getHours())}:${dos(d.getMinutes())}`; };
const isoLocal = (t) => `${fechaLocal(t)}T${horaLocal(t)}`;
export const limpio = (s) => String(s || '').replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
const yaml = (s) => JSON.stringify(String(s ?? ''));


export function titulo(v) {
  const [desde, hasta] = v.lugares || [];
  return [limpio(desde), limpio(hasta || v.destino)].filter(Boolean).join(' → ') || 'Recorrido';
}

// Nombre base de los tres archivos, p. ej. «2026-11-30 1000 — Casa → Oficina».
export const nombreBase = (v) => `${fechaLocal(v.inicio)} ${horaLocal(v.inicio).replace(':', '')} — ${titulo(v)}`;

export function validar(v) {
  if (!v?.id || !/^atlas-\d{14}$/.test(v.id) || !Array.isArray(v.puntos) || v.puntos.length < 2) throw new Error('Recorrido no válido');
}

// Devuelve los tres archivos: { md, gpx, svg } (texto).
export function archivos(v, base = nombreBase(v)) {
  const [desde, hasta] = v.lugares || [];
  const r = v.resumen || {};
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

# ${horaLocal(v.inicio)} · ${titulo(v)}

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
  return { md, gpx: gpx(v, titulo(v)), svg: svg(v) };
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
