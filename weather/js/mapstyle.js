// The base map: OpenStreetMap data served by OpenFreeMap, drawn like a night poster.
// The sea is cobalt with a stipple of lights, the land a black wall in short strokes, and
// coasts and roads glow. Weather is painted between the land and the lines, so coasts,
// borders and names stay readable on top of it.

export const FIRST_LINE = 'shore'; // weather goes directly beneath this layer

const NAME = ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']];
const SIGN = ['Weather']; // our own lettering, from style.css; other scripts fall back to the fonts of the device
const ink = '#0b0722', cream = '#fff3d6', gold = '#ffc64a', flame = '#ff4b22';

const byZoom = (...stops) => ['interpolate', ['linear'], ['zoom'], ...stops];

const towns = (id, classes, minzoom, size, paint) => ({
  id, type: 'symbol', source: 'osm', 'source-layer': 'place', minzoom,
  filter: ['match', ['get', 'class'], classes, true, false],
  layout: {
    'text-field': ['upcase', NAME], 'text-font': SIGN, 'text-size': size, 'text-max-width': 8, 'text-padding': 6, 'text-letter-spacing': 0.04,
    'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
  },
  paint: { 'text-halo-width': 1.8, 'text-halo-color': ink, ...paint },
});

const line = (id, from, filter, minzoom, paint) => ({ id, type: 'line', source: 'osm', 'source-layer': from, ...(filter && { filter }), ...(minzoom && { minzoom }), paint });
const roads = ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], true, false];

export const style = {
  version: 8,
  sources: {
    osm: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
  },
  layers: [
    // Both textures come from brush.js. Each kind of layer costs the first visit a wait for the graphics compiler, so there is nothing
    // beneath them, and the sea has no smooth edge of its own: the shore covers it.
    { id: 'land', type: 'background', paint: { 'background-pattern': 'land' } },
    { id: 'sea', type: 'fill', source: 'osm', 'source-layer': 'water', paint: { 'fill-pattern': 'sea', 'fill-antialias': false } },
    line('shore', 'water', null, 0, { 'line-color': 'rgba(11,7,34,.62)', 'line-width': byZoom(2, 1.8, 7, 4, 11, 5) }),
    line('coast', 'water', null, 0, { 'line-color': cream, 'line-width': byZoom(2, 0.6, 7, 1.2, 11, 1.6) }),
    line('river', 'waterway', ['==', ['get', 'class'], 'river'], 9, { 'line-color': '#7fd4ff', 'line-width': 0.8, 'line-opacity': 0.6 }),
    line('road', 'transportation', roads, 7, { 'line-color': flame, 'line-width': byZoom(7, 0.6, 11, 2.6), 'line-opacity': byZoom(7, 0.55, 10, 0.95) }),
    line('state', 'boundary', ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]], 3, { 'line-color': gold, 'line-width': 0.9, 'line-dasharray': [3, 2], 'line-opacity': 0.85 }),
    line('country', 'boundary', ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]], 0, { 'line-color': gold, 'line-width': byZoom(2, 0.7, 7, 1.7) }),
    {
      id: 'peak', type: 'symbol', source: 'osm', 'source-layer': 'mountain_peak', minzoom: 9.5,
      layout: {
        'text-field': ['concat', '▲\n', ['upcase', NAME], ['case', ['has', 'ele_ft'], ['concat', '\n', ['to-string', ['get', 'ele_ft']], ' FT'], '']],
        'text-font': SIGN, 'text-size': 10, 'text-max-width': 7, 'text-padding': 8, 'text-anchor': 'top',
        'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
      },
      paint: { 'text-color': gold, 'text-halo-color': ink, 'text-halo-width': 1.6 },
    },
    towns('town', ['town', 'village', 'suburb'], 8.5, 10.5, { 'text-color': '#ffdca6' }),
    towns('city', ['city'], 4, byZoom(4, 10.5, 9, 14), { 'text-color': cream }),
    towns('country-name', ['country'], 1.5, byZoom(2, 11, 6, 15), { 'text-color': gold }),
  ],
};
