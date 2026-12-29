import { AttributionControl, Map as MapView, Marker } from '../vendor/maplibre/maplibre-gl.mjs';
import { Clock, HOUR, fromNow } from './clock.js';
import { MODELS, latSpanOf, timeline } from './data.js';
import { Field } from './field.js';
import { mercX, mercY } from './grids.js';
import { Loop } from './loops.js';
import { setInk, style } from './mapstyle.js';
import { Overlay } from './overlay.js';
import { Panel, el } from './panel.js';
import { Particles } from './particles.js';
import { distance, search } from './place.js';
import { LAYERS, LEVELS, UNITS, compass, ticks } from './scales.js';
import { Strip } from './strip.js';

const $ = (id) => document.getElementById(id);
const phone = matchMedia('(max-width: 899px)');
const HOURS_PER_SECOND = 2.5; // how fast the forecast plays

// ---------------------------------------------------------------- what is on screen, kept on this device

const STORE = 'weather-map';
const state = {
  layer: 'wind', model: 'ecmwf', hours: 2, motion: true, places: [], place: null,
  units: { temp: 'F', wind: 'mph', size: 'US' }, view: { lat: 34.5, lon: -118.5, zoom: 5.2 },
};
try { Object.assign(state, JSON.parse(localStorage.getItem(STORE))); } catch { /* first visit, or storage is off */ }

const link = new URLSearchParams(location.hash.slice(1));
const numbers = (text) => (text ?? '').split(',').map(Number);
const onEarth = (lat, lon) => Math.abs(lat) <= 85 && Math.abs(lon) <= 180; // false for anything that is not a number
if (link.has('map')) {
  const [zoom, lat, lon] = numbers(link.get('map'));
  if (onEarth(lat, lon) && zoom >= 0 && zoom <= 22) state.view = { zoom, lat, lon };
  state.place = null;
}
if (link.has('at')) {
  const [lat, lon] = numbers(link.get('at'));
  if (onEarth(lat, lon)) state.place = { lat, lon, name: link.get('name') || `${lat}, ${lon}` };
}
state.layer = link.get('layer') ?? state.layer;
state.model = link.get('model') ?? state.model;
if (!LAYERS[state.layer]) state.layer = 'wind';
if (!MODELS[state.model]) state.model = 'ecmwf';

let saving;
function remember() {
  clearTimeout(saving);
  saving = setTimeout(() => {
    const { zoom, lat, lon } = state.view, hash = new URLSearchParams({ map: [zoom.toFixed(2), lat.toFixed(3), lon.toFixed(3)], layer: state.layer, model: state.model });
    if (state.place) { hash.set('at', [state.place.lat.toFixed(4), state.place.lon.toFixed(4)]); hash.set('name', state.place.name); }
    history.replaceState(null, '', `#${hash}`.replaceAll('%2C', ','));
    try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* storage is off: nothing to keep */ }
  }, 400);
}

// ---------------------------------------------------------------- time

const thisHour = () => Math.floor(Date.now() / HOUR) * HOUR;
let time = thisHour(); // the hour on the map
let lineEnd = time + 14 * 24 * HOUR; // the last hour the current model reaches
let archive = null; // when looking back at old radar or satellite, the end of that loop
let playing = false;
let level = 0; // height of the wind map: an air pressure in hPa, or 0 for the ground

const observed = () => LAYERS[state.layer].observed === true;
const height = () => (state.layer === 'wind' ? level : 0);

/** The model behind the map: the chosen one, or the first that has this layer at all. */
function mapModel() {
  const has = (id) => MODELS[id].domain(state.layer, { level: height() }) !== null;
  return has(state.model) ? state.model : Object.keys(MODELS).find(has);
}

const app = {
  clock: new Clock(),
  start: time,
  get time() { return time; },
  get model() { return state.model; },
  get modelName() { return MODELS[state.model].name; },
  get units() { return state.units; },

  redrawStrip() {
    const table = panel.strip();
    strip.render({ start: app.start, end: lineEnd, clock: app.clock, px: phone.matches ? 14 : 18, group: 3, ...table });
    strip.root.classList.toggle('idle', observed());
  },

  /** A place's forecast arrived: from here on, hours are shown in its time zone. */
  placeReady() {
    const { zone, time: hours } = panel.data;
    app.clock = new Clock(zone);
    app.start = hours.findLast((t) => t <= Date.now()) ?? hours[0];
    time = Math.max(time, app.start);
    showTime();
    requestAnimationFrame(keepPinVisible);
  },

  goToDay(midnight) {
    const same = midnight + app.clock.parts(time).h * HOUR;
    strip.go(Math.max(app.start, same));
  },
};

// ---------------------------------------------------------------- pieces

const map = new MapView({
  container: 'map', style, center: [state.view.lon, state.view.lat], zoom: state.view.zoom, minZoom: 2, maxZoom: 12,
  dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: false,
});
map.touchZoomRotate.disableRotation();
map.keyboard.disableRotation();
map.addControl(new AttributionControl({ compact: true, customAttribution: '<a href="https://open-meteo.com/">Open-Meteo</a>, ECMWF, NOAA, NASA, Iowa State, RainViewer' }), 'bottom-right');
document.querySelector('.maplibregl-ctrl-attrib').classList.remove('maplibregl-compact-show'); // credits start folded behind their (i)

let settle; // the wait for a finger that has stopped moving
const strip = new Strip($('strip'), {
  onGrab: pause,
  onHover: (t) => panel.tick(t),
  onTime(t, settled) {
    time = settled ? Math.round(t / 60e3) * 60e3 : t;
    showTime();
    if (observed()) return;
    clearTimeout(settle);
    sync({ quick: !settled });
    if (!settled) settle = setTimeout(sync, 120);
  },
});
const panel = new Panel(app);
const pin = new Marker({ element: el('div', { class: 'pin' }, el('span')) });

let overlay, field, loop, particles;
let view = null; // the piece of the world that is loaded, a little larger than the screen

// ---------------------------------------------------------------- keeping the map up to date

/** Load a new piece of the world, unless the screen still fits inside the last one. */
function frameView(force) {
  const box = map.getContainer(), W = box.clientWidth, H = box.clientHeight;
  if (!W || !H) return;
  const zoom = map.getZoom(), centre = map.getCenter().wrap(), world = 512 * 2 ** zoom;
  const x = mercX(centre.lng), y = mercY(centre.lat), dx = W / 2 / world, dy = H / 2 / world;
  state.view = { lat: centre.lat, lon: centre.lng, zoom };
  remember();
  const fits = view && Math.abs(zoom - view.zoom) < 0.45 && x - dx >= view.x0 && x + dx <= view.x1 && y - dy >= view.y0 - 1e-9 && y + dy <= view.y1 + 1e-9;
  if (fits && !force) return;
  const roomy = 1.2, x0 = x - dx * roomy, x1 = x + dx * roomy, y0 = Math.max(0, y - dy * roomy), y1 = Math.min(1, y + dy * roomy);
  const w = (x1 - x0) * world, h = (y1 - y0) * world; // in screen pixels
  const cell = Math.max(2, Math.sqrt(w * h / (phone.matches ? 130e3 : 300e3))), fine = Math.min(1, 1300 / Math.max(w, h));
  view = {
    x0, x1, y0, y1, zoom, key: [x0, x1, y0, y1].map((v) => v.toFixed(7)).join(),
    field: { w: Math.round(w / cell), h: Math.round(h / cell) }, photo: { w: Math.round(w * fine), h: Math.round(h * fine) },
  };
}

/** Bring the map in line with the current layer, model, view and time. */
function sync({ quick = false } = {}) {
  if (!view || !overlay) return;
  if (observed()) {
    const end = archive ?? Math.floor(Date.now() / 300e3) * 300e3;
    loop.open({ layer: state.layer, view, ...view.photo, end, hours: state.hours });
  } else {
    field.show({ layer: state.layer, level: height(), model: mapModel(), view, ...view.field, t: time, playing, quick });
  }
}

/** The reach of the current model decides how long the timeline is. */
async function measure() {
  if (observed() || !view) return;
  const domain = MODELS[mapModel()].domain(state.layer, { span: latSpanOf(view), level: height() });
  try {
    const { steps } = await timeline(domain), end = steps.at(-1).t;
    if (end !== lineEnd) { lineEnd = end; app.redrawStrip(); }
  } catch { /* the map itself reports loading trouble */ }
}

// ---------------------------------------------------------------- words around the map

let trouble = null;

function say(text, { busy = false, retry = null } = {}) {
  $('status').replaceChildren(text, ...(retry ? [' ', el('button', { type: 'button', onclick: retry }, 'Try again')] : []));
  document.querySelector('.dock').classList.toggle('busy', busy);
}

function notice(text, action) {
  $('notice').hidden = !text;
  $('notice').replaceChildren(text ?? '', ...(action ? [el('button', { type: 'button', onclick: action.run }, action.label)] : []));
}

function showTime() {
  const { clock } = app;
  if (observed()) {
    const t = loop?.time;
    $('time').textContent = t ? `${clock.date(t)}, ${clock.minute(t)}${clock.suffix(t)}` : LAYERS[state.layer].name;
  } else {
    const t = Math.round(time / HOUR) * HOUR;
    $('time').textContent = `${clock.date(t)}, ${clock.hour(t)}${clock.suffix(t)}`;
  }
  panel.tick();
}

function onField(status) {
  trouble = status.error ?? null;
  const name = MODELS[mapModel()].name;
  if (trouble) return say('This hour did not load.', { retry: () => { field.retry(); sync(); } });
  $('model-run').textContent = `${app.clock.hour(status.run)} run`;
  const past = time > status.end + HOUR / 2;
  say(past ? `${name} maps end ${app.clock.day(status.end)} ${app.clock.hour(status.end)}` : status.waiting ? 'Loading' : time <= thisHour() ? 'Now' : cap(fromNow(time)), { busy: status.waiting });
}

const cap = (s) => s[0].toUpperCase() + s.slice(1);

function onPaint(shown) {
  particles.set(state.motion && shown.layer === 'wind' ? shown : null);
  labelPin();
  const seen = shown.a.value.some((v, i) => i % 97 === 0 && v === v);
  notice(seen ? null : shown.layer === 'waves' ? 'No sea in view.' : shown.layer === 'smoke' ? 'Smoke maps cover the US only.' : `${MODELS[mapModel()].name} covers the US only.`,
    seen || shown.layer === 'waves' || shown.layer === 'smoke' ? null : { label: 'Use ECMWF instead', run: () => setModel('ecmwf') });
}

function onLoop() {
  if (!observed()) return;
  const { frames, at, plan, error, waiting, loaded, filling } = loop;
  $('loop').max = Math.max(1, frames.length - 1);
  $('loop').value = at;
  $('loop').disabled = frames.length < 2;
  const old = loop.time ? cap(fromNow(loop.time)) : '';
  if (error) { say(frames.length ? error.message : 'Nothing to show'); notice(frames.length ? null : error.message); } else {
    notice(null);
    say(waiting ? 'Loading' : filling && loaded < frames.length ? `${old}. Loaded ${loaded} of ${frames.length}` : `${old}${plan?.short && state.hours > 2 ? '. Only 2 hours are kept outside the US' : ''}`, { busy: waiting || (filling && loaded < frames.length) });
  }
  $('loop').setAttribute('aria-valuetext', loop.time ? app.clock.minute(loop.time) : '');
  showTime();
}

function labelPin() {
  const { place } = state, text = pin.getElement().firstChild;
  if (!place || observed()) { text.textContent = ''; return; }
  const seen = field.read(place.lat, place.lon), layer = LAYERS[state.layer], data = panel.data;
  if (!seen) { text.textContent = ''; return; }
  let { value } = seen;
  if (state.layer === 'temp' && data?.models[state.model]) { // the forecast is adjusted to the spot's height, the map is not
    value = data.models[state.model].temp[data.time.findLastIndex((t) => t <= time + HOUR / 2)] ?? value;
  }
  text.textContent = layer.say(value, state.units) + (seen.dir === null ? '' : ` from ${compass(seen.dir)}`);
}

function drawLegend() {
  const layer = LAYERS[state.layer], box = $('legend');
  box.replaceChildren();
  if (!layer.ramp) return;
  const [from, to] = height() ? layer.aloft : layer.range, place = (v) => `left:${((v - from) / (to - from) * 100).toFixed(1)}%`;
  const bar = (ramp) => el('div', { class: 'ramp', style: `background:${ramp.gradient(from, to)}` });
  if (layer.words) {
    box.append(el('div', { class: 'title' }, 'Rain or snow'), bar(layer.ramp), el('div', { class: 'marks words' }, ...layer.words.map(([word, v]) => el('span', { style: place(v) }, word))));
    return;
  }
  const { units } = state, a = layer.of(from, units), b = layer.of(to, units);
  const slack = (b - a) / 200, marks = ticks(a, b).filter((v) => v >= a - slack && v <= b + slack);
  const unit = layer.flip ? el('button', { type: 'button', title: 'Change units', onclick: () => {
    const all = Object.keys(UNITS[layer.flip]);
    setUnit(layer.flip, all[(all.indexOf(units[layer.flip]) + 1) % all.length]);
  } }, layer.unit(units)) : el('span', {}, layer.unit(units));
  const heights = Object.entries(LEVELS).sort(([p], [q]) => (+p && +q ? q - p : p - q)); // the ground, then upwards
  const windAt = (at) => `Wind at ${Array.isArray(at) ? (units.size === 'US' ? `${at[0].toLocaleString('en-US')} ft` : `${at[1].toLocaleString('en-US')} m`) : at}`;
  const name = state.layer !== 'wind' ? el('span', {}, layer.name) : el('label', { class: 'pick' }, windAt(LEVELS[level]),
    el('select', { 'aria-label': 'Height of the wind map', onchange: (e) => setLevel(+e.target.value) }, ...heights.map(([p, at]) => el('option', { value: p, selected: +p === level }, windAt(at)))));
  box.append(el('div', { class: 'title' }, name, unit), bar(layer.ramp), ...(layer.snow ? [bar(layer.snow)] : []),
    el('div', { class: 'marks' }, ...marks.map((v) => el('span', { style: `left:${((v - a) / (b - a) * 100).toFixed(1)}%` }, String(v)))));
}

function drawModels() {
  const id = mapModel(), pick = $('model');
  pick.replaceChildren(...Object.entries(MODELS).map(([key, m]) => el('option', { value: key, selected: key === (observed() ? state.model : id), disabled: !observed() && m.domain(state.layer, { level: height() }) === null }, `${m.name}: ${m.note}`)));
  $('model-name').textContent = MODELS[observed() ? state.model : id].name;
  if (observed()) $('model-run').textContent = 'for the table';
  document.querySelector('.model').hidden = observed() && !state.place;
}

// ---------------------------------------------------------------- choices

/** White names and coastlines over dark pictures: satellite, and the strong winds higher up. */
const ink = () => overlay && setInk(map, state.layer === 'satellite' || height() > 0);

function setLayer(layer) {
  pause();
  state.layer = layer;
  for (const b of $('layers').children) {
    b.setAttribute('aria-pressed', b.dataset.layer === layer);
    if (b.dataset.layer === layer) $('layers').scrollTo({ left: b.offsetLeft - ($('layers').clientWidth - b.offsetWidth) / 2, behavior: overlay ? 'smooth' : 'auto' });
  }
  overlay?.clear();
  notice(null);
  if (observed()) { field?.stop(); particles?.set(null); } else loop?.close();
  ink();
  $('loopbar').hidden = !observed();
  $('strip').hidden = observed() && !state.place;
  $('loop-end').min = layer === 'satellite' ? new Date(Date.now() - 90 * 24 * HOUR).toISOString().slice(0, 11) + '00:00' : '2011-01-01T00:00';
  drawLegend();
  drawModels();
  labelPin();
  showTime();
  strip.root.classList.toggle('idle', observed());
  measure();
  sync();
  remember();
}

function setModel(model) {
  pause();
  state.model = model;
  overlay.clear();
  notice(null);
  drawModels();
  measure();
  panel.draw();
  sync();
  remember();
}

function setLevel(pressure) {
  pause();
  level = pressure;
  ink();
  overlay.clear();
  drawLegend();
  drawModels();
  measure();
  sync();
}

function setUnit(kind, unit) {
  state.units = { ...state.units, [kind]: unit };
  drawLegend();
  drawSettings();
  labelPin();
  panel.draw();
  remember();
}

// ---------------------------------------------------------------- playing

let ticking = 0, last = 0, hold = 0;

function play() {
  playing = true;
  $('play').setAttribute('aria-pressed', true);
  $('play').setAttribute('aria-label', 'Pause');
  last = performance.now();
  if (observed()) { if (loop.at >= loop.frames.length - 1) hold = 0; loop.fill(); } else {
    if (time >= strip.end - HOUR) time = app.start;
    sync();
  }
  ticking = requestAnimationFrame(tick);
}

function pause() {
  if (!playing) return;
  playing = false;
  cancelAnimationFrame(ticking);
  $('play').setAttribute('aria-pressed', false);
  $('play').setAttribute('aria-label', 'Play');
  if (observed()) return;
  time = app.start + Math.round((time - app.start) / HOUR) * HOUR;
  strip.seek(time);
  showTime();
  sync();
}

function tick(now) {
  if (!playing) return;
  ticking = requestAnimationFrame(tick);
  if (observed()) {
    if (now - last < hold || loop.loaded < Math.min(6, loop.frames.length)) return;
    last = now;
    loop.next();
    hold = loop.at === loop.frames.length - 1 ? 1100 : state.hours > 2 ? 75 : 130;
    return;
  }
  const next = time + Math.min(100, now - last) * HOURS_PER_SECOND * HOUR / 1000;
  last = now;
  if (next >= Math.min(strip.end, lineEnd)) return pause();
  if (field.ready(next)) { time = next; strip.seek(time); showTime(); }
  sync();
}

// ---------------------------------------------------------------- places

const label = (lat, lon) => `${lat.toFixed(3)}, ${lon.toFixed(3)}`;

function openPlace(place) {
  state.place = { name: place.name, lat: place.lat, lon: place.lon };
  pin.setLngLat([place.lon, place.lat]).addTo(map);
  $('strip').hidden = false;
  drawModels();
  drawStar();
  labelPin();
  panel.open({ ...state.place });
  remember();
}

function closePlace() {
  state.place = null;
  pin.remove();
  app.clock = new Clock();
  app.start = thisHour();
  panel.close();
  $('strip').hidden = observed();
  drawModels();
  showTime();
  remember();
}

function keepPinVisible() {
  if (!state.place) return;
  if (!pinInView()) map.easeTo({ center: [state.place.lon, state.place.lat], offset: [0, (roof() - 20) / 2], duration: 350 });
}

const roof = () => document.querySelector('.top').offsetHeight + 40; // the search box and layer buttons, and room for the pin's label

function pinInView() {
  if (!state.place) return false;
  const { x, y } = map.project([state.place.lon, state.place.lat]), { clientWidth, clientHeight } = map.getContainer();
  return x > 24 && x < clientWidth - 24 && y > roof() && y < clientHeight - 20;
}

/** Go to a place from the search box: far ones at once, near ones with a glide. */
function visit(place) {
  const camera = { center: [place.lon, place.lat], zoom: Math.max(map.getZoom(), 7.5) }, { lat, lng } = map.getCenter();
  if (distance(lat, lng, place.lat, place.lon) > 800) map.jumpTo(camera); else map.easeTo({ ...camera, duration: 700 });
  openPlace(place);
}

/** Name a tapped spot after the label under the finger, the peak it is on, or the nearest town. */
function nameSpot(point, { lat, lng }) {
  const reach = [[point.x - 12, point.y - 12], [point.x + 12, point.y + 12]];
  const nameOf = (f) => f.properties['name:en'] ?? f.properties['name:latin'] ?? f.properties.name;
  const [tapped] = map.queryRenderedFeatures(reach, { layers: ['peak', 'city', 'town'] });
  if (tapped) return { name: nameOf(tapped), lon: tapped.geometry.coordinates[0], lat: tapped.geometry.coordinates[1] };
  const near = map.querySourceFeatures('osm', { sourceLayer: 'place', filter: ['match', ['get', 'class'], ['city', 'town', 'village', 'hamlet', 'suburb'], true, false] })
    .filter((f) => f.geometry.type === 'Point' && nameOf(f))
    .map((f) => ({ name: nameOf(f), km: distance(lat, lng, f.geometry.coordinates[1], f.geometry.coordinates[0]) }))
    .sort((a, b) => a.km - b.km)[0];
  return { lat, lon: lng, name: !near || near.km > 120 ? label(lat, lng) : near.km < 2 ? near.name : `Near ${near.name}` };
}

const same = (a, b) => Math.abs(a.lat - b.lat) < 0.005 && Math.abs(a.lon - b.lon) < 0.005;

function drawStar() {
  const on = state.places.some((p) => same(p, state.place));
  $('star').setAttribute('aria-pressed', on);
  $('star').title = on ? 'Remove from saved places' : 'Save this place';
}

$('star').onclick = () => {
  const { place } = state, kept = state.places.filter((p) => !same(p, place));
  state.places = kept.length < state.places.length ? kept : [...state.places, place];
  drawStar();
  remember();
};
$('close').onclick = closePlace;

// ---------------------------------------------------------------- search

const box = $('query'), list = $('results');
let asked = 0;

function offer(groups) {
  const size = UNITS.size[state.units.size];
  const detail = (p) => [p.detail, p.height ? `${Math.round(size.heightOf(p.height)).toLocaleString('en-US')} ${size.height}` : ''].filter(Boolean).join(' · ');
  list.replaceChildren(...groups.flatMap(({ head, items }) => (items.length ? [
    ...(head ? [el('li', { class: 'head' }, head)] : []),
    ...items.map((p) => el('li', {}, el('button', { type: 'button', onclick: () => { hideResults(); box.value = ''; visit(p); } }, p.name, detail(p) ? el('small', {}, detail(p)) : null))),
  ] : [])));
  list.hidden = !list.children.length;
}

function hideResults() { list.hidden = true; box.blur(); }

async function find() {
  const text = box.value.trim(), turn = ++asked;
  if (text.length < 2) return offer([{ head: 'Saved places', items: state.places }]);
  let items;
  try { items = await search(text, map.getCenter().wrap()); } catch { items = null; }
  if (turn !== asked) return;
  offer([{ items: items ?? [] }]);
  if (!items?.length) {
    list.replaceChildren(el('li', { class: 'head' }, items ? `Nothing found for "${text}". Try a town, a peak, or coordinates.` : 'Search is not answering. Check your connection.'));
    list.hidden = false;
  }
}

let typing;
box.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(find, 250); });
box.addEventListener('focus', find);
$('search').addEventListener('submit', async (e) => {
  e.preventDefault();
  clearTimeout(typing);
  await find();
  list.querySelector('button')?.click();
});
$('search').parentElement.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return hideResults();
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const all = [box, ...list.querySelectorAll('button')], i = all.indexOf(document.activeElement);
  if (i < 0 || list.hidden) return;
  e.preventDefault();
  all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus();
});
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.find')) list.hidden = true; });

$('locate').onclick = () => {
  say('Finding your location', { busy: true });
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => { visit({ name: 'My location', lat: coords.latitude, lon: coords.longitude }); sync(); },
    (error) => say(error.code === 1 ? 'Location is turned off for this page' : 'Your location could not be found'),
    { timeout: 12e3, maximumAge: 5 * 60e3 },
  );
};

// ---------------------------------------------------------------- controls

$('layers').append(...Object.entries(LAYERS).map(([key, layer]) => {
  const b = el('button', { type: 'button', 'aria-pressed': key === state.layer, onclick: () => key !== state.layer && setLayer(key) }, layer.name);
  b.dataset.layer = key;
  return b;
}));
$('play').onclick = () => (playing ? pause() : play());
$('model').onchange = (e) => setModel(e.target.value);

$('loop').oninput = (e) => { pause(); loop.fill(); loop.show(+e.target.value); };
$('loop-hours').append(...[2, 12, 24].map((h) => el('button', { type: 'button', onclick: () => { state.hours = h; drawLoopBar(); sync(); remember(); } }, `${h} hours`)));
$('loop-end').onclick = (e) => { try { e.target.showPicker(); } catch { /* phones open it on their own */ } };
$('loop-end').onchange = (e) => {
  const t = Date.parse(e.target.value); // read in this device's time zone
  archive = t && t < Date.now() - 10 * 60e3 ? t : null;
  drawLoopBar();
  sync();
};
$('loop-now').onclick = () => { archive = null; $('loop-end').value = ''; drawLoopBar(); sync(); };

function drawLoopBar() {
  [...$('loop-hours').children].forEach((b, i) => b.setAttribute('aria-pressed', [2, 12, 24][i] === state.hours));
  $('loop-now').hidden = !archive;
  $('loop-date').textContent = archive ? `Until ${new Clock().formats.full.format(archive)}, ${new Clock().hour(archive)}` : 'Past date';
}

function drawSettings() {
  const pick = (name, options, now, set) => [el('span', {}, name), el('div', {}, el('div', { class: 'seg', role: 'group', 'aria-label': name },
    ...options.map(([value, text]) => el('button', { type: 'button', 'aria-pressed': value === now, onclick: () => set(value) }, text))))];
  const { units } = state;
  $('choices').replaceChildren(
    ...pick('Temperature', [['F', '°F'], ['C', '°C']], units.temp, (v) => setUnit('temp', v)),
    ...pick('Wind', Object.keys(UNITS.wind).map((k) => [k, k]), units.wind, (v) => setUnit('wind', v)),
    ...pick('Rain, snow, height', [['US', 'inches, feet'], ['metric', 'mm, cm, m']], units.size, (v) => setUnit('size', v)),
    ...pick('Moving wind lines', [[true, 'On'], [false, 'Off']], state.motion, (v) => { state.motion = v; drawSettings(); particles.set(v && state.layer === 'wind' ? field.shown : null); remember(); }),
  );
}
$('open-settings').onclick = () => { drawSettings(); $('settings').showModal(); };
for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });

document.addEventListener('keydown', (e) => {
  if (e.key !== ' ' || e.target.closest('input, select, button, a, dialog')) return;
  e.preventDefault();
  if (playing) pause(); else play();
});

// ---------------------------------------------------------------- start

map.on('style.load', () => {
  overlay = new Overlay(map);
  field = new Field(overlay, { onPaint, onStatus: onField });
  loop = new Loop(overlay, onLoop);
  particles = new Particles(map);
  setLayer(state.layer);
  if (state.place) openPlace(state.place);
});
let pinSeen = false;
map.on('moveend', () => { frameView(); sync(); pinSeen = pinInView(); });
map.on('resize', () => { // the forecast below grew or shrank: keep the pin on screen if it was
  if (pinSeen) requestAnimationFrame(keepPinVisible);
  frameView();
  sync();
});

let tap;
map.on('click', (e) => {
  clearTimeout(tap);
  tap = setTimeout(() => openPlace(nameSpot(e.point, e.lngLat.wrap())), 230); // unless it turns into a double tap
});
map.on('dblclick', () => clearTimeout(tap));
map.on('zoomstart', () => clearTimeout(tap));

phone.addEventListener('change', () => app.redrawStrip());

/** Coming back to the page after a while: move "now" along and look for newer runs. */
let checked = Date.now();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { pause(); return; }
  if (Date.now() - checked < 10 * 60e3) return;
  checked = Date.now();
  if (!state.place) app.start = thisHour();
  time = Math.max(time, app.start);
  if (state.place) panel.load(); else app.redrawStrip();
  measure();
  sync();
});

frameView(true);
drawLoopBar();
app.redrawStrip();
showTime();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js');
  navigator.serviceWorker.ready.then(({ active }) => setTimeout(() => { // by then the page has loaded everything it needs
    active.postMessage([location.href, ...performance.getEntriesByType('resource').map((e) => e.name)]);
  }, 4000));
}
