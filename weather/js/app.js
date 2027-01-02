import { calendar } from './calendar.js';
import { Clock, HOUR, fromNow } from './clock.js';
import { MODELS, hoursOf, latSpanOf, timeline } from './data.js';
import { Field } from './field.js';
import { mercX, mercY } from './grids.js';
import { ENOUGH, Loop } from './loops.js';
import { style } from './mapstyle.js';
import { hints, menu } from './menu.js';
import { thrifty, warmUp } from './net.js';
import { Overlay } from './overlay.js';
import { Panel, el } from './panel.js';
import { Particles } from './particles.js';
import { distance, forecast, search } from './place.js';
import { LAYERS, LEVELS, UNITS, compass, ticks } from './scales.js';
import { startPainting, sun } from './sky.js';
import { Strip } from './strip.js';

const $ = (id) => document.getElementById(id), house = document.querySelector('.app');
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
  const [zoom, lat, lon] = numbers(link.get('map')), { view } = state;
  const same = Math.abs(zoom - view.zoom) < 0.006 && Math.abs(lat - view.lat) < 0.0006 && Math.abs(lon - view.lon) < 0.0006; // the address is rounded: this is where we left off
  if (!same && onEarth(lat, lon) && zoom >= 0 && zoom <= 22) state.view = { zoom, lat, lon };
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

/** The model behind a map: the chosen one, or the first that has this layer at all. */
function mapModel(layer = state.layer, at = height()) {
  const has = (id) => MODELS[id].domain(layer, { level: at }) !== null;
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
    strip.render({ start: app.start, end: lineEnd, clock: app.clock, px: phone.matches ? 14 : 18, group: 3, at: state.place ?? state.view, ...table });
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
const overlay = new Overlay(), loop = new Loop(overlay, onLoop), field = new Field(overlay, { onPaint, onStatus: onField, onCalm, early });
const flag = el('div', { class: 'pin' }, el('span')); // marks the place, with what the map says there
let map, pin, particles; // these take the longest to start, and the weather does not wait for them
let gliding = false, held = false; // whether the map is on its way to a place, and a picture waits for it to get there
let view = null; // the piece of the world that is loaded, a little larger than the screen

// ---------------------------------------------------------------- keeping the map up to date

/** The piece of the world to load when the map is at `aim`, which is { lat, lon, zoom }. The one we have will do if the screen fits inside it. `roomy` is its size in screens. */
function viewAt({ lat, lon, zoom }, had = null, roomy = 1.2) {
  const { clientWidth: W, clientHeight: H } = $('map'), world = 512 * 2 ** zoom, x = mercX(lon), y = mercY(lat), dx = W / 2 / world, dy = H / 2 / world;
  if (had && Math.abs(zoom - had.zoom) < 0.45 && x - dx >= had.x0 && x + dx <= had.x1 && y - dy >= had.y0 - 1e-9 && y + dy <= had.y1 + 1e-9) return had;
  const x0 = x - dx * roomy, x1 = x + dx * roomy, y0 = Math.max(0, y - dy * roomy), y1 = Math.min(1, y + dy * roomy);
  const w = (x1 - x0) * world, h = (y1 - y0) * world; // in screen pixels
  const cell = Math.max(2, Math.sqrt(w * h / (phone.matches ? 130e3 : 300e3))), fine = Math.min(1, 1300 / Math.max(w, h));
  return {
    x0, x1, y0, y1, zoom, key: [x0, x1, y0, y1].map((v) => v.toFixed(7)).join(),
    field: { w: Math.round(w / cell), h: Math.round(h / cell) }, photo: { w: Math.round(w * fine), h: Math.round(h * fine) },
  };
}

let dusk; // the wait before the timeline shows day and night for where the map is now

/** Load a new piece of the world if it takes one. `aim` is where the map is going to be, if it is on its way. */
function frameView({ force = false, aim = null } = {}) {
  const { clientWidth, clientHeight } = $('map');
  if (!clientWidth || !clientHeight) return;
  if (map && !aim) {
    const { lat, lng } = map.getCenter().wrap();
    state.view = { lat, lon: lng, zoom: map.getZoom() };
    remember();
    clearTimeout(dusk);
    dusk = setTimeout(() => { if (state.place) return; strip.shine(state.view); showTime(); }, 400);
  }
  view = viewAt(aim ?? state.view, force ? null : view);
}

/** What the forecast map has to show, with a `change` or two. */
const present = (change) => ({ layer: state.layer, level: height(), model: mapModel(), view, ...view.field, t: time, playing: false, quick: false, ...change });

/** What the radar or satellite loop has to show. */
const past = (layer) => ({ layer, view, ...view.photo, end: archive ?? Math.floor(Date.now() / 300e3) * 300e3, hours: state.hours });

/** Nobody is waiting for anything: get the newest radar and satellite picture ready. */
function onCalm() { for (const layer of ['radar', 'satellite']) loop.prepare(past(layer)); }

/** Bring the map in line with the current layer, model, view and time. */
function sync({ quick = false } = {}) {
  if (!view) return;
  if (observed()) loop.open(past(state.layer)); else field.show(present({ playing, quick }));
}

let measured = 0;

/** The reach of the current model decides how long the timeline is. */
async function measure() {
  if (observed() || !view) return;
  const domain = MODELS[mapModel()].domain(state.layer, { span: latSpanOf(view), level: height() }), turn = ++measured;
  const reach = ({ end }) => {
    if (end === lineEnd) return;
    lineEnd = end;
    if (!panel.strip().end) app.redrawStrip(); // a place's table has an end of its own
  };
  if (hoursOf(domain)?.whole) reach(hoursOf(domain)); // what we know already, until we know better
  try {
    const line = await timeline(domain);
    if (turn === measured) reach(line);
  } catch { /* the map itself reports loading trouble */ }
}

// ---------------------------------------------------------------- words around the map

let trouble = null, mapless = false;

function say(text, { busy = false, retry = null } = {}) {
  $('status').replaceChildren(text, ...(retry ? [' ', el('button', { type: 'button', onclick: retry }, 'Try again')] : []));
  house.classList.toggle('busy', busy);
}

function notice(text, action) {
  if (mapless) { text = 'The base map did not load.'; action = { label: 'Try again', run: () => location.reload() }; }
  $('notice').hidden = !text;
  $('notice').replaceChildren(text ?? '', ...(action ? [el('button', { type: 'button', onclick: action.run }, action.label)] : []));
}

const [hourSign, dateSign, zoneSign] = ['b', 'i', 'i'].map((tag) => $('time').appendChild(el(tag)));

function showTime() {
  const { clock } = app, t = observed() ? loop.time : Math.round(time / HOUR) * HOUR;
  hourSign.textContent = !t ? LAYERS[state.layer].name : observed() ? clock.minute(t) : clock.hour(t);
  dateSign.textContent = t ? ` ${clock.date(t)}` : '';
  zoneSign.textContent = t ? clock.suffix(t) : '';
  lamps(t ?? time);
  panel.tick();
}

let lit = 0, evening;

/** When it is night there at that hour, dusk falls on the house and its lamps go on, a moment after everything that matters has changed. */
function lamps(t) {
  evening = t;
  lit ||= setTimeout(() => {
    const { lat, lon } = state.place ?? state.view, { up, down } = sun(evening, lat, lon);
    lit = 0;
    house.classList.toggle('night', evening < up || evening > down);
  }, 120);
}

function onField(status) {
  trouble = status.error ?? null;
  const name = MODELS[mapModel()].name;
  if (trouble) return say('This hour did not load.', { retry: () => { field.retry(); sync(); } });
  $('model-run').textContent = `${Date.now() - status.run > 18 * HOUR ? `${app.clock.day(status.run)} ` : ''}${app.clock.hour(status.run)} run`;
  const past = time > status.end + HOUR / 2;
  say(past ? `${name} maps end ${app.clock.day(status.end)} ${app.clock.hour(status.end)}` : status.waiting && !status.near ? 'Loading' : time <= thisHour() ? 'Now' : cap(fromNow(time)), { busy: status.waiting });
}

const cap = (s) => s[0].toUpperCase() + s.slice(1);

function onPaint(shown) {
  particles?.set(state.motion && shown.layer === 'wind' ? shown : null);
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
  $('loop').style.setProperty('--at', `${at / $('loop').max * 100}%`);
  const old = loop.time ? cap(fromNow(loop.time)) : '';
  if (error) { say(frames.length ? error.message : 'Nothing to show'); notice(frames.length ? null : error.message); } else {
    notice(null);
    say(waiting ? 'Loading' : filling && loaded < frames.length ? `${old}. Loaded ${loaded} of ${frames.length}` : `${old}${plan?.short && state.hours > 2 ? '. Only 2 hours are kept outside the US' : ''}`, { busy: waiting || loop.coming });
  }
  $('loop').setAttribute('aria-valuetext', loop.time ? app.clock.minute(loop.time) : '');
  showTime();
}

function labelPin() {
  const { place } = state, text = flag.firstChild;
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
  const unit = layer.flip ? el('button', { type: 'button', 'data-tip': 'Change units', onclick: () => {
    const all = Object.keys(UNITS[layer.flip]);
    setUnit(layer.flip, all[(all.indexOf(units[layer.flip]) + 1) % all.length]);
  } }, layer.unit(units)) : el('span', {}, layer.unit(units));
  let name = el('span', {}, layer.name);
  if (state.layer === 'wind') {
    const heights = Object.keys(LEVELS).map(Number).sort((p, q) => (p && q ? q - p : p - q)); // the ground, then upwards
    const say = (at) => (Array.isArray(at) ? (units.size === 'US' ? `${at[0].toLocaleString('en-US')} ft` : `${at[1].toLocaleString('en-US')} m`) : at);
    name = el('button', { type: 'button', class: 'pick', 'data-tip': 'Choose a height' }, `Wind at ${say(LEVELS[level])}`);
    menu(name, {
      label: 'Height of the wind map', kind: 'floors', pick: setLevel,
      items: () => [...heights].reverse().map((p) => ({ value: p, name: cap(say(LEVELS[p])), on: p === level })), // like the buttons in a lift
      ahead: () => field.offer(heights.filter((p) => p !== level).map((p) => present({ level: p, model: mapModel('wind', p) }))), // while the menu is open
    });
  }
  box.append(el('div', { class: 'title' }, name, unit), bar(layer.ramp), ...(layer.snow ? [bar(layer.snow)] : []),
    el('div', { class: 'marks' }, ...marks.map((v) => el('span', { style: `left:${((v - a) / (b - a) * 100).toFixed(1)}%` }, String(v)))));
}

function drawModels() {
  $('model-name').textContent = MODELS[observed() ? state.model : mapModel()].name;
  if (observed()) $('model-run').textContent = 'for the table';
  $('model').hidden = observed() && !state.place;
}

menu($('model'), {
  label: 'Weather model', kind: 'models', pick: setModel,
  items: () => Object.entries(MODELS).map(([key, m]) => ({ value: key, name: m.name, note: m.note, on: key === (observed() ? state.model : mapModel()), off: !observed() && m.domain(state.layer, { level: height() }) === null })),
  ahead: () => view && !observed() && field.offer(Object.keys(MODELS).filter((id) => id !== mapModel()).map((id) => present({ model: id }))), // while the menu is open
});

// ---------------------------------------------------------------- choices

function setLayer(layer) {
  pause();
  state.layer = layer;
  for (const b of $('layers').children) {
    b.setAttribute('aria-pressed', b.dataset.layer === layer);
    if (b.dataset.layer === layer) $('layers').scrollTo({ left: b.offsetLeft - $('layers').offsetLeft - ($('layers').clientWidth - b.offsetWidth) / 2, behavior: map ? 'smooth' : 'auto' });
  }
  field.wipe();
  notice(null);
  if (observed()) { field.stop(); particles?.set(null); } else loop.close();
  $('loopbar').hidden = !observed();
  $('strip').hidden = observed() && !state.place;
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
  field.wipe();
  notice(null);
  drawModels();
  measure();
  sync();
  requestAnimationFrame(() => setTimeout(() => panel.draw())); // the map first: a table takes longer to draw
  remember();
}

function setLevel(pressure) {
  pause();
  level = pressure;
  field.wipe();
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
    if (now - last < hold || loop.loaded < Math.min(ENOUGH, loop.frames.length)) return;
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
  pin?.setLngLat([place.lon, place.lat]).addTo(map);
  $('strip').hidden = false;
  drawModels();
  drawStar();
  labelPin();
  panel.open({ ...state.place });
  remember();
}

function closePlace() {
  state.place = null;
  pin?.remove();
  app.clock = new Clock();
  app.start = thisHour();
  panel.close();
  $('strip').hidden = observed();
  drawModels();
  showTime();
  remember();
}

let owed = false; // whether to look at the pin again when the map is at rest

function keepPinVisible() {
  if (!state.place || !map || pinInView()) return;
  if (map.isMoving()) { owed = true; return; } // it may be on its way there
  map.easeTo({ center: [state.place.lon, state.place.lat], offset: [0, (roof() + floor() - map.getContainer().clientHeight) / 2], duration: 350 });
}

const roof = () => document.querySelector('.top').offsetHeight + 76; // the search box and layer buttons, and room for the pin's sign
const floor = () => (phone.matches && $('legend').offsetTop || map.getContainer().clientHeight - 8) - 12; // on a phone the scale would cover the pin

function pinInView() {
  if (!state.place || !map) return false;
  const { x, y } = map.project([state.place.lon, state.place.lat]);
  return x > 24 && x < map.getContainer().clientWidth - 24 && y > roof() && y < floor();
}

const aimAt = ({ lat, lon }) => ({ lat, lon, zoom: Math.max(state.view.zoom, 7.5) });

/** How much of the screen a piece of the world fills right now. */
function filled({ x0, x1, y0, y1 }) {
  const b = map.getBounds(), w = mercX(b.getWest()), e = mercX(b.getEast()), n = mercY(b.getNorth()), s = mercY(b.getSouth());
  return Math.max(0, Math.min(e, x1) - Math.max(w, x0)) * Math.max(0, Math.min(s, y1) - Math.max(n, y0));
}

/** While the map glides to another place, what is on screen stays until the picture for there fills more of it. */
function early() {
  const { shown } = field;
  return held = gliding && Boolean(shown) && shown.view !== view && filled(view) < filled(shown.view);
}

let aiming;

/** Someone may choose this place next: its forecast can be on its way, and its map too. */
function expect(place, wait) {
  clearTimeout(aiming);
  if (!thrifty()) aiming = setTimeout(() => {
    forecast(place.lat, place.lon).catch(() => {});
    if (view && !observed()) field.offer([present({ view: viewAt(aimAt(place), null, 1.5), w: 120, h: 120 })]); // a coarse picture brings the same numbers, and how tall the map will be depends on the forecast
  }, wait);
}

/** Go to a place from the search box: far ones at once, near ones with a glide, during which the map there is loading already. */
async function visit(place) {
  clearTimeout(aiming);
  openPlace(place); // first, because it takes room from the map
  if (!await started) return;
  const aim = aimAt(place), camera = { center: [aim.lon, aim.lat], zoom: aim.zoom }, { lat, lng } = map.getCenter();
  if (distance(lat, lng, aim.lat, aim.lon) > 800) return map.jumpTo(camera);
  map.easeTo({ ...camera, duration: 700 });
  gliding = map.isMoving();
  frameView({ aim });
  sync();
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
  $('star').dataset.tip = on ? 'Remove from saved places' : 'Save this place';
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
    ...items.map((p) => el('li', {}, el('button', { type: 'button', onclick: () => { hideResults(); box.value = ''; visit(p); }, onpointerenter: (e) => expect(p, e.pointerType === 'mouse' ? 60 : 0), onfocus: () => expect(p, 200) }, p.name, detail(p) ? el('small', {}, detail(p)) : null))),
  ] : [])));
  list.hidden = !list.children.length;
}

function hideResults() { list.hidden = true; box.blur(); }

async function find() {
  const text = box.value.trim(), turn = ++asked;
  if (text.length < 2) return offer([{ head: 'Saved places', items: state.places }]);
  let items;
  try { items = await search(text, state.view); } catch { items = null; }
  if (turn !== asked) return;
  offer([{ items: items ?? [] }]);
  if (items?.length) expect(items[0], 300); else {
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
  const b = el('button', { type: 'button', 'aria-pressed': key === state.layer, onclick: () => key !== state.layer && setLayer(key) });
  b.innerHTML = `<svg aria-hidden="true"><use href="#l-${key}"/></svg><span>${layer.name}</span>`;
  b.onpointerenter = (e) => { // a head start
    if (!view || key === state.layer) return;
    if (layer.observed) return loop.prepare(past(key));
    clearTimeout(aiming);
    aiming = setTimeout(() => field.offer([present({ layer: key, level: 0, model: mapModel(key, 0) })]), e.pointerType === 'mouse' ? 50 : 0);
  };
  b.onpointerleave = () => clearTimeout(aiming); // the mouse was only passing
  b.onpointercancel = () => field.offer([]); // the finger is scrolling the buttons
  b.dataset.layer = key;
  return b;
}));
$('play').onclick = () => (playing ? pause() : play());

$('loop').oninput = (e) => { pause(); loop.fill(); loop.show(+e.target.value); };
$('loop-hours').append(...[2, 12, 24].map((h) => el('button', { type: 'button', onclick: () => { state.hours = h; drawLoopBar(); sync(); remember(); } }, `${h} hours`)));
const lookBack = (t) => { archive = t < Date.now() - 10 * 60e3 ? t : null; drawLoopBar(); sync(); };
$('loop-date').onclick = () => calendar($('calendar'), {
  at: archive ?? Date.now(), pick: lookBack,
  first: state.layer === 'satellite' ? Date.now() - 90 * 24 * HOUR : Date.parse('2011-01-01T00:00'), // as far back as the archives go
});
$('loop-now').onclick = () => lookBack(Infinity);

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
    ...pick('Moving wind lines', [[true, 'On'], [false, 'Off']], state.motion, (v) => { state.motion = v; drawSettings(); particles?.set(v && state.layer === 'wind' ? field.shown : null); remember(); }),
  );
}
$('open-settings').onclick = () => { drawSettings(); $('settings').showModal(); };
for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });

document.addEventListener('keydown', (e) => {
  if (e.key !== ' ' || e.target.closest('input, button, a, dialog')) return;
  e.preventDefault();
  if (playing) pause(); else play();
});

// ---------------------------------------------------------------- the base map

/** Start the base map, put the weather on it, and follow its moves. */
async function startMap() {
  const { AttributionControl, Map: MapView, Marker } = await import('../vendor/maplibre/maplibre-gl.mjs');
  map = new MapView({
    container: 'map', style, center: [state.view.lon, state.view.lat], zoom: state.view.zoom, minZoom: 2, maxZoom: 12,
    dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: false,
  });
  overlay.begin(map);
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new AttributionControl({ compact: true, customAttribution: '<a href="https://open-meteo.com/">Open-Meteo</a>, ECMWF, NOAA, NASA, Iowa State, RainViewer' }), 'bottom-right');
  document.querySelector('.maplibregl-ctrl-attrib').classList.remove('maplibregl-compact-show'); // credits start folded behind their (i)
  pin = new Marker({ element: flag });
  if (state.place) pin.setLngLat([state.place.lon, state.place.lat]).addTo(map);

  map.on('style.load', () => {
    overlay.attach(map);
    particles ??= new Particles(map);
    if (field.shown) onPaint(field.shown);
  });
  let pinSeen = false;
  map.on('move', () => { if (held && !early()) field.refresh(); });
  map.on('moveend', () => {
    gliding = false;
    frameView();
    sync();
    pinSeen = pinInView();
    if (owed) requestAnimationFrame(keepPinVisible);
    owed = false;
  });
  map.on('resize', () => { // the forecast below grew or shrank: keep the pin on screen if it was
    if (pinSeen) requestAnimationFrame(keepPinVisible);
    if (map.isMoving()) return; // what matters is where it ends
    frameView();
    sync();
  });

  let tap;
  map.on('click', (e) => {
    clearTimeout(tap);
    const spot = nameSpot(e.point, e.lngLat.wrap());
    forecast(spot.lat, spot.lon).catch(() => {}); // on its way while we wait
    tap = setTimeout(() => openPlace(spot), 230); // unless it turns into a double tap
  });
  map.on('dblclick', () => clearTimeout(tap));
  map.on('zoomstart', () => clearTimeout(tap));
  frameView();
  sync();
  return true;
}

// ---------------------------------------------------------------- start

for (const type of ['pointerdown', 'keydown', 'wheel']) addEventListener(type, () => warmUp(), { capture: true, passive: true });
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

hints();
overlay.first.then(startPainting);
drawLoopBar();
app.redrawStrip();
setLayer(state.layer);
if (state.place) openPlace(state.place); // this decides how much room is left for the map
frameView({ force: true });
measure();
sync();
const started = startMap().catch((error) => { // no connection, most likely: the forecasts below the map still work
  console.warn('The base map did not load:', error);
  mapless = true;
  notice();
  return false;
});

// ---------------------------------------------------------------- the copy on this device

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const { serviceWorker } = navigator, renew = () => serviceWorker.ready.then(({ active }) => active.postMessage('renew'));
  // Browsers look for a newer sw.js on their own, but only once the page has gone quiet, and a short visit may end before that.
  serviceWorker.register('sw.js').then((here) => serviceWorker.controller && here.update()).catch(() => {});
  if (serviceWorker.controller) renew();
  serviceWorker.addEventListener('controllerchange', () => setTimeout(renew, 4000)); // sw.js is new here: let the page load everything it needs first
  let touched = false;
  for (const type of ['pointerdown', 'keydown', 'wheel']) addEventListener(type, () => { touched = true; }, { once: true, capture: true, passive: true });
  serviceWorker.addEventListener('message', () => { // a newer version of this page has arrived: use it now if nobody has begun to use this one, or else next time
    if (touched || performance.now() > 10e3) return;
    try {
      if (Date.now() - localStorage.getItem('weather-renewed') < HOUR) return;
      localStorage.setItem('weather-renewed', Date.now());
    } catch { return; }
    location.reload();
  });
}
