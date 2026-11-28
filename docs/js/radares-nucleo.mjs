// Núcleo compartido por la app y la herramienta de actualización (sin dependencias del navegador).

// Península, Baleares, Ceuta y Melilla + Canarias.
export const CONSULTA = '[out:json][timeout:120];(node["highway"="speed_camera"](35.1,-9.6,43.9,4.6);node["enforcement"~"maxspeed|average_speed"](35.1,-9.6,43.9,4.6);node["highway"="speed_camera"](27.5,-18.3,29.5,-13.3););out body;';

// Elementos de Overpass → [lat, lon, límite (0 = desconocido), sentido en grados (-1 = desconocido), nota]
export function compactar(elementos) {
  const vistos = new Set();
  const r = [];
  for (const e of elementos) {
    if (e.type !== 'node' || vistos.has(e.id)) continue;
    vistos.add(e.id);
    const t = e.tags || {};
    const max = parseInt(t.maxspeed, 10) || 0;
    const dir = /^\d+(\.\d+)?$/.test(t.direction || '') ? Math.round(+t.direction) : -1;
    const nota = (t.note || t.description || t.ref || '').slice(0, 80);
    r.push([+e.lat.toFixed(6), +e.lon.toFixed(6), max, dir, nota]);
  }
  return r;
}
