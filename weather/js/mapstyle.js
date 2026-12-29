// The base map: OpenStreetMap data served by OpenFreeMap, drawn as ink on
// paper. Weather is painted between the land and the lines, so coasts, borders
// and names stay readable on top of it.

export const FIRST_LINE = 'coast'; // weather goes directly beneath this layer

const NAME = ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']];
const REGULAR = ['Noto Sans Regular'], BOLD = ['Noto Sans Bold'];

const onPaper = { text: '#111', soft: '#444', halo: 'rgba(255,255,255,.85)', line: '#3c4043', border: '#5f6368', road: '#8a8d91' };
const onPhoto = { text: '#fff', soft: '#eee', halo: 'rgba(0,0,0,.75)', line: 'rgba(255,255,255,.75)', border: 'rgba(255,255,255,.7)', road: 'rgba(255,255,255,.35)' };

const towns = (id, classes, minzoom, size, font = REGULAR) => ({
  id, type: 'symbol', source: 'osm', 'source-layer': 'place', minzoom,
  filter: ['match', ['get', 'class'], classes, true, false],
  layout: {
    'text-field': NAME, 'text-font': font, 'text-size': size, 'text-max-width': 8, 'text-padding': 6,
    'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
  },
  paint: { 'text-halo-width': 1.4, 'text-halo-blur': 0.4 },
});

export const style = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    osm: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
  },
  layers: [
    { id: 'land', type: 'background', paint: { 'background-color': '#fbfaf7' } },
    { id: 'water', type: 'fill', source: 'osm', 'source-layer': 'water', paint: { 'fill-color': '#e6edf0' } },
    {
      id: FIRST_LINE, type: 'line', source: 'osm', 'source-layer': 'water',
      paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.6, 7, 1, 11, 1.2] },
    },
    {
      id: 'river', type: 'line', source: 'osm', 'source-layer': 'waterway', minzoom: 9, filter: ['==', ['get', 'class'], 'river'],
      paint: { 'line-width': 0.6, 'line-opacity': 0.5 },
    },
    {
      id: 'road', type: 'line', source: 'osm', 'source-layer': 'transportation', minzoom: 7,
      filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], true, false],
      paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.4, 11, 1.4], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0.35, 10, 0.7] },
    },
    {
      id: 'state', type: 'line', source: 'osm', 'source-layer': 'boundary', minzoom: 3,
      filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
      paint: { 'line-width': 0.8, 'line-dasharray': [3, 2] },
    },
    {
      id: 'country', type: 'line', source: 'osm', 'source-layer': 'boundary',
      filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
      paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.6, 7, 1.4] },
    },
    {
      id: 'peak', type: 'symbol', source: 'osm', 'source-layer': 'mountain_peak', minzoom: 9.5,
      layout: {
        'text-field': ['concat', '▲\n', NAME, ['case', ['has', 'ele_ft'], ['concat', '\n', ['to-string', ['get', 'ele_ft']], ' ft'], '']],
        'text-font': REGULAR, 'text-size': 10.5, 'text-max-width': 7, 'text-padding': 8, 'text-anchor': 'top',
        'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
      },
      paint: { 'text-halo-width': 1.2 },
    },
    towns('town', ['town', 'village', 'suburb'], 8.5, 11),
    towns('city', ['city'], 4, ['interpolate', ['linear'], ['zoom'], 4, 11, 9, 14.5]),
    towns('country-name', ['country'], 1.5, ['interpolate', ['linear'], ['zoom'], 2, 11, 6, 15], BOLD),
  ],
};

/** Dark ink over weather colours, white ink over satellite photos. */
export function setInk(map, photo) {
  const c = photo ? onPhoto : onPaper;
  map.setPaintProperty('coast', 'line-color', c.line);
  map.setPaintProperty('river', 'line-color', c.line);
  map.setPaintProperty('road', 'line-color', c.road);
  map.setPaintProperty('state', 'line-color', c.border);
  map.setPaintProperty('country', 'line-color', c.line);
  for (const id of ['peak', 'town', 'city', 'country-name']) {
    map.setPaintProperty(id, 'text-color', id === 'peak' || id === 'town' ? c.soft : c.text);
    map.setPaintProperty(id, 'text-halo-color', c.halo);
  }
}
