// ATLAS · estilo de mapa propio sobre teselas vectoriales de OpenFreeMap (OpenMapTiles, OSM).
// Dos paletas: TÁCTICO (verde sobre negro) y NOCTURNO (rojo, conserva la visión de noche).

export const PALETAS = {
  tactico: {
    fondo: '#040605', agua: '#06121a', verde: '#07100b', urbano: '#080b09', edificio: '#0e1511', edificioBorde: '#1b2a21',
    viaMenor: '#151b17', viaSecundaria: '#1f2922', viaPrincipal: '#2b3a30', autovia: '#3a5244',
    borde: '#020302', limite: '#1d2a22', texto: '#5f7a68', textoFuerte: '#8fb09a', halo: '#020302',
    ruta: '#2ee07a', rutaBorde: '#04170b', radar: '#ffb000', yo: '#e9fff1',
  },
  nocturno: {
    // Fondo negro; calles en rojo medio-oscuro escalonado y edificios casi negros con borde marcado:
    // se lee el mapa sin teñir la pantalla de rojo. La ruta, en rojo vivo, sigue siendo lo que más destaca.
    fondo: '#000000', agua: '#030001', verde: '#020000', urbano: '#030000', edificio: '#080100', edificioBorde: '#2e0703',
    viaMenor: '#230503', viaSecundaria: '#320804', viaPrincipal: '#440b05', autovia: '#5a0f06',
    borde: '#000000', limite: '#260603', texto: '#7a2010', textoFuerte: '#a82e18', halo: '#000000',
    ruta: '#d8341a', rutaBorde: '#1a0300', radar: '#ff7a1a', yo: '#ff6a4a',
  },
};

const ancho = (base) => ['interpolate', ['exponential', 1.5], ['zoom'], 6, base * 0.25, 12, base, 16, base * 4, 19, base * 12];

export function estilo(nombre = 'tactico') {
  const p = PALETAS[nombre] || PALETAS.tactico;
  const clase = (c) => ['match', ['get', 'class'], c, true, false];
  const via = (id, clases, color, w, min = 0) => ({
    id, type: 'line', source: 'osm', 'source-layer': 'transportation', minzoom: min,
    filter: ['all', ['match', ['get', 'class'], clases, true, false], ['!=', ['get', 'brunnel'], 'tunnel']],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': color, 'line-width': ancho(w) },
  });
  return {
    version: 8,
    name: 'ATLAS ' + nombre,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      osm: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '© OpenStreetMap · OpenFreeMap' },
    },
    layers: [
      { id: 'fondo', type: 'background', paint: { 'background-color': p.fondo } },
      { id: 'urbano', type: 'fill', source: 'osm', 'source-layer': 'landuse',
        filter: ['match', ['get', 'class'], ['residential', 'commercial', 'industrial', 'retail'], true, false],
        paint: { 'fill-color': p.urbano } },
      { id: 'verde', type: 'fill', source: 'osm', 'source-layer': 'park', paint: { 'fill-color': p.verde } },
      { id: 'agua', type: 'fill', source: 'osm', 'source-layer': 'water', paint: { 'fill-color': p.agua } },
      // Edificios en ciudad: bloques con borde fino, visibles al acercarse (zoom 14+).
      { id: 'edificios', type: 'fill', source: 'osm', 'source-layer': 'building', minzoom: 14,
        paint: { 'fill-color': p.edificio, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 1] } },
      { id: 'edificios-borde', type: 'line', source: 'osm', 'source-layer': 'building', minzoom: 15,
        paint: { 'line-color': p.edificioBorde, 'line-width': 0.6 } },
      { id: 'limites', type: 'line', source: 'osm', 'source-layer': 'boundary', filter: ['<=', ['get', 'admin_level'], 4],
        paint: { 'line-color': p.limite, 'line-dasharray': [3, 3], 'line-width': 0.8 } },
      via('via-menor', ['minor', 'service'], p.viaMenor, 1.1, 12),
      via('via-terciaria', ['tertiary'], p.viaSecundaria, 1.4, 9),
      via('via-secundaria', ['secondary'], p.viaSecundaria, 1.7, 8),
      via('via-principal', ['primary', 'trunk'], p.viaPrincipal, 2.1, 5),
      via('via-autovia', ['motorway'], p.autovia, 2.5, 4),
      { id: 'nombres-vias', type: 'symbol', source: 'osm', 'source-layer': 'transportation_name', minzoom: 13,
        layout: { 'symbol-placement': 'line', 'text-field': ['coalesce', ['get', 'name:es'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-letter-spacing': 0.08, 'text-transform': 'uppercase' },
        paint: { 'text-color': p.texto, 'text-halo-color': p.halo, 'text-halo-width': 1.5 } },
      { id: 'refs-vias', type: 'symbol', source: 'osm', 'source-layer': 'transportation_name', minzoom: 7,
        filter: ['all', ['has', 'ref'], clase(['motorway', 'trunk', 'primary'])],
        layout: { 'symbol-placement': 'line', 'symbol-spacing': 400, 'text-field': ['get', 'ref'],
          'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-rotation-alignment': 'viewport' },
        paint: { 'text-color': p.textoFuerte, 'text-halo-color': p.halo, 'text-halo-width': 2 } },
      { id: 'lugares', type: 'symbol', source: 'osm', 'source-layer': 'place',
        filter: ['match', ['get', 'class'], ['city', 'town', 'village', 'suburb'], true, false],
        layout: { 'text-field': ['coalesce', ['get', 'name:es'], ['get', 'name']], 'text-font': ['Noto Sans Bold'],
          'text-size': ['match', ['get', 'class'], 'city', 15, 'town', 13, 11], 'text-transform': 'uppercase',
          'text-letter-spacing': 0.18 },
        paint: { 'text-color': p.textoFuerte, 'text-halo-color': p.halo, 'text-halo-width': 2 } },
    ],
  };
}

// Capas propias (ruta, radares, rastro) que se vuelven a poner tras cambiar de estilo.
export function capasPropias(map, nombre) {
  const p = PALETAS[nombre] || PALETAS.tactico;
  const vacio = { type: 'FeatureCollection', features: [] };
  for (const id of ['ruta', 'rastro', 'radares', 'destino']) {
    if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: map.__datos?.[id] || vacio });
  }
  map.addLayer({ id: 'rastro', type: 'line', source: 'rastro',
    paint: { 'line-color': p.ruta, 'line-opacity': 0.25, 'line-width': 2, 'line-dasharray': [1, 2] } });
  map.addLayer({ id: 'ruta-borde', type: 'line', source: 'ruta', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': p.rutaBorde, 'line-width': ancho(5) } });
  map.addLayer({ id: 'ruta', type: 'line', source: 'ruta', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': p.ruta, 'line-width': ancho(2.6) } });
  map.addLayer({ id: 'radares', type: 'circle', source: 'radares', minzoom: 9,
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 2, 15, 6], 'circle-color': p.fondo,
      'circle-stroke-color': p.radar, 'circle-stroke-width': 1.6 } });
  map.addLayer({ id: 'radares-limite', type: 'symbol', source: 'radares', minzoom: 13, filter: ['>', ['get', 'max'], 0],
    layout: { 'text-field': ['to-string', ['get', 'max']], 'text-font': ['Noto Sans Bold'], 'text-size': 11,
      'text-offset': [0, -1.3], 'text-allow-overlap': true },
    paint: { 'text-color': p.radar, 'text-halo-color': p.halo, 'text-halo-width': 2 } });
  map.addLayer({ id: 'destino', type: 'circle', source: 'destino',
    paint: { 'circle-radius': 7, 'circle-color': p.fondo, 'circle-stroke-color': p.ruta, 'circle-stroke-width': 2.5 } });
}

export function ponerDatos(map, id, datos) {
  map.__datos = map.__datos || {};
  map.__datos[id] = datos;
  const s = map.getSource(id);
  if (s) s.setData(datos);
}
