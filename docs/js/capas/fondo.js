// ATLAS · fondos de satélite (solo uno a la vez; las calles, nombres y la ruta quedan encima):
//  · Satélite: Esri World Imagery, alta resolución (la fecha de la foto varía según la zona).
//  · Sentinel-2 sin nubes: mosaico anual de 10 m de la ESA (EOX, uso no comercial).
//  · Satélite de ayer: NASA GIBS, VIIRS color real, 375 m. Sirve para ver nubes, humo o nieve recientes.
import { registrar } from './indice.js';

const ayer = () => new Date(Date.now() - 30 * 3600e3).toISOString().slice(0, 10); // ya completa en todo el mundo
const FONDOS = {
  'sat-esri': {
    nombre: 'Satélite', nota: 'Foto aérea de alta resolución (Esri World Imagery). La fecha de la foto depende de la zona.',
    fuente: () => ({ type: 'raster', tileSize: 256, maxzoom: 19, tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      attribution: 'Satélite © Esri, Maxar, Earthstar Geographics' }),
  },
  'sat-s2': {
    nombre: 'Sentinel-2 sin nubes', nota: 'Mosaico de 10 m de la ESA sin nubes, último año completo (EOX, uso no comercial).',
    fuente: () => ({ type: 'raster', tileSize: 256, maxzoom: 15,
      tiles: ['https://tiles.maps.eox.at/?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS=s2cloudless-2024_3857&STYLES=&FORMAT=image/jpeg&SRS=EPSG:3857&WIDTH=256&HEIGHT=256&BBOX={bbox-epsg-3857}'],
      attribution: '<a href="https://s2maps.eu">Sentinel-2 cloudless - https://s2maps.eu</a> by <a href="https://eox.at">EOX IT Services GmbH</a> (Contains modified Copernicus Sentinel data 2024)' }),
  },
  'sat-ayer': {
    nombre: 'Satélite de ayer', nota: 'Imagen de color real de ayer (NASA VIIRS, 375 m): nubes, humo de incendios, nieve.',
    info: () => `Imagen del ${new Date(ayer() + 'T12:00').toLocaleDateString('es-ES')} · NASA GIBS (VIIRS)`,
    fuente: () => ({ type: 'raster', tileSize: 256, maxzoom: 9,
      tiles: [`https://gibs.earthdata.nasa.gov/wms/epsg3857/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS=VIIRS_SNPP_CorrectedReflectance_TrueColor&STYLES=&FORMAT=image/jpeg&SRS=EPSG:3857&WIDTH=256&HEIGHT=256&TIME=${ayer()}&BBOX={bbox-epsg-3857}`],
      attribution: 'Imagen © NASA GIBS / VIIRS' }),
  },
};

function quitar(map, id) {
  if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(id)) map.removeSource(id);
}

function poner(c, id) {
  const { map, modo } = c;
  quitar(map, id);
  map.addSource(id, FONDOS[id].fuente());
  const noche = modo === 'nocturno';
  // Encima del fondo y de las manchas de parques y agua; debajo de límites, calles y nombres.
  const antes = ['edificios', 'limites', 'via-menor'].find((x) => map.getLayer(x));
  map.addLayer({ id, type: 'raster', source: id, paint: {
    'raster-fade-duration': 0,
    // De noche, en gris oscuro: se ve el terreno sin deslumbrar.
    'raster-saturation': noche ? -1 : -0.15, 'raster-brightness-max': noche ? 0.32 : 0.8, 'raster-contrast': noche ? 0.1 : 0 } }, antes);
}

for (const [id, f] of Object.entries(FONDOS)) {
  registrar({
    id, grupo: 'FONDO DEL MAPA', excluye: 'fondo', nombre: f.nombre, nota: f.nota, info: f.info,
    encender: (c) => poner(c, id),
    reponer: (c) => poner(c, id),
    apagar: ({ map }) => quitar(map, id),
  });
}
