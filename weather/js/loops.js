// Radar and satellite: pictures of what has already happened. A loop is a list
// of times; frames load newest first, then coarse to fine so it can play early.

import { latOf, lonOf } from './grids.js';
import { getJson, getText, insist, thrifty } from './net.js';
import { radar as colours } from './scales.js';

const MIN = 60e3, HOUR = 60 * MIN;
const iso = (t) => new Date(t).toISOString().slice(0, 19) + 'Z';
const floorTo = (t, step) => Math.floor(t / step) * step;
const between = (first, last, step) => Array.from({ length: Math.round((last - first) / step) + 1 }, (_, i) => first + i * step);
const spacing = (hours) => (hours <= 2 ? 5 : hours <= 12 ? 10 : 20) * MIN;

// ---------------------------------------------------------------- radar colours

// Radar arrives as coloured pictures. Each source's colour table turns them back
// into echo strength (dBZ), so every frame is drawn in the same colours no matter
// where it came from. Strength is stored as half-dBZ steps plus one; 0 is no echo.

const flip = (rgb) => (rgb & 255) << 16 | rgb & 0xff00 | rgb >> 16; // canvas pixels are stored blue first
const table = (rgbs, first, step) => rgbs.map((rgb, i) => [flip(rgb), Math.round((first + i * step) * 2) + 1]);
const unpack = (text) => text.match(/.{6}/g).map((h) => parseInt(h, 16));

function shades(stops, n) { // n even steps from each stop to the next
  return stops.flatMap((a, i) => (i === stops.length - 1 ? [a] : Array.from({ length: n }, (_, k) => [16, 8, 0].reduce((out, bit) => {
    const from = a >> bit & 255, to = stops[i + 1] >> bit & 255;
    return out | Math.round(from + (to - from) * k / n) << bit;
  }, 0))));
}

const NOAA = table(shades([0x777777, 0x00ecec, 0x01a0f6, 0x0000f6, 0x00ff00, 0x00c800, 0x009000, 0xffff00, 0xe7c000, 0xff9000, 0xff0000, 0xd60000, 0xc00000, 0xff00ff, 0x9955c9, 0xffffff], 10), 0, 0.5);
const IOWA = table(unpack(
  '7080ab6c7daa6779a96376a85f73a75b70a6576da44f67a24b64a14761a0435e9f415b9e4361a24568a6486faa4a76ae4d7db24f84b6518bbb5699c3' +
  '599fc75ba6cb5eadcf60b4d462bbd865c2dc67c9e06ad0e46fd6e868d6d759d6b352d6a24bd69043d67e3cd66d35d65b11d51811d11710cd1710c816' +
  '10c4160fbc150fb7140eb3140eaf130eab130da6120da2120d9e110c99110c95100c91100b880f0b840e0a800e0a7c0d0a770d09730c096f0c096b0b' +
  '08660b08620a095e09327308467d085b88076f9207849d0698a806adb205c1bd05d6c704ead204ffe200ffd800ffd300ffce00ffc900ffc400ffc000' +
  'ffbb00ffb600ffb100ffac00ffa700ffa200ff9900ff9400ff8f00ff8a00ff8500ff8000ff0000f80000f10000ea0000e30000d50000cd0000c60000' +
  'bf0000b80000b10000aa0000a300009b00009400008d00007f0000780000710000fffffffff5ffffeaffffdfffffd4ffffc9ffffbeffffb3ffff9dff' +
  'ff92ffff75fffc6bfdf960faf656f7f34bf4f040f1ed36efea2bece720e9e10be3b200ffac00fca400f79b00f49300ef8800ea'), 3.5, 0.5);
const RAINVIEWER = table(unpack(
  '9288719e9375aa9e79b6a97ec2b482cec087d2c48bd6c88fdacc93ded09788ddee6cd1eb51c5e836bae51baee200a3e0009ad50091ca0088bf007fb4' +
  '0077aa0070a300699c006295005b8e005588005180004e78004a70004768ffee00ffe000ffd200ffc500ffb700ffaa00ff9f00ff9500ff8b00ff8100' +
  'ff4400f23600e62800d91b00cd0d00c10000a800008f00007600005d0000ffaaffff9fffff95ffff8bffff81ffff77ffff6cffff62ffff58ffff4eff'), 5, 1);

const PALETTE = Uint32Array.from({ length: 256 }, (_, i) => (i ? colours.pack((i - 1) / 2) : 0));

function decode(image, source) {
  const pixels = new Uint32Array(image.data.buffer), out = new Uint8Array(pixels.length), known = new Map(source);
  let last = -1, code = 0;
  for (let i = 0; i < out.length; i++) {
    const p = pixels[i];
    if (p >>> 24 < 60) continue;
    const rgb = p & 0xffffff;
    if (rgb !== last) {
      last = rgb;
      code = known.get(rgb);
      if (code === undefined) { known.set(rgb, code = nearest(rgb, source)); }
    }
    out[i] = code;
  }
  return out;
}

function nearest(rgb, source) {
  let best = Infinity, code = 0;
  for (const [c, value] of source) {
    const d = ((c & 255) - (rgb & 255)) ** 2 + ((c >> 8 & 255) - (rgb >> 8 & 255)) ** 2 + ((c >> 16) - (rgb >> 16)) ** 2;
    if (d < best) { best = d; code = value; }
  }
  return best < 2500 ? code : 0;
}

const bench = document.createElement('canvas').getContext('2d', { willReadFrequently: true });

/** Run `fn` on a clean w x h canvas and return its pixels. */
function pixels(w, h, fn) {
  Object.assign(bench.canvas, { width: w, height: h });
  bench.imageSmoothingEnabled = false;
  fn(bench);
  return bench.getImageData(0, 0, w, h);
}

// ---------------------------------------------------------------- fetching

const LIMIT = 30e3;

/** Get a picture. When no reply comes, this asks a second time. Whatever else goes wrong is for the loop to deal with. */
function picture(url, signal) {
  const { host } = new URL(url);
  return insist(async (over, heard) => {
    try {
      const r = await fetch(url, { signal: over });
      if (!r.ok) throw new Error(`${r.status} from ${host}`);
      heard();
      const blob = await r.blob();
      if (!blob.type.startsWith('image/')) throw new Error(`No picture from ${host}`); // some servers send an error as text and call it a success
      return blob;
    } catch (error) { throw Object.assign(error, { final: true }); }
  }, { tries: 2, limit: LIMIT, signal, from: host });
}

const LATE = 2000;

/**
 * Wait for something that was asked for ahead, at the time `since`. It may be stuck on its way, so once it is
 * late, whoever waits for it gets a request of their own, and the first of the two to arrive will do.
 */
function orAnew(early, since, signal, anew) {
  let here = false;
  const first = Promise.resolve(early).finally(() => { here = true; });
  const late = new Promise((done) => { setTimeout(done, since + LATE - performance.now()); });
  return Promise.race([first, late.then(() => (here || signal.aborted ? first : anew()))]);
}

const EARTH = 20037508.342789;
const metres = (v) => [v.x0 * 2 - 1, 1 - v.y1 * 2, v.x1 * 2 - 1, 1 - v.y0 * 2].map((k) => (k * EARTH).toFixed(0)).join();

const wms = (base, args) => `${base}?${new URLSearchParams({ SERVICE: 'WMS', VERSION: '1.1.1', REQUEST: 'GetMap', STYLES: '', ...args })}`;

// ---------------------------------------------------------------- sources

const middle = (view) => ({ lon: lonOf((((view.x0 + view.x1) / 2) % 1 + 1) % 1), lat: latOf((view.y0 + view.y1) / 2) });
const inLower48 = ({ lat, lon }) => lat > 22 && lat < 51 && lon > -128 && lon < -64;

/**
 * Several machines answer for Iowa State. Now and then one of them cannot find its pictures, and a connection
 * stays with the machine it got. Another name is another connection, so after an error the next one is used.
 */
const ARCHIVE = ['mesonet', 'mesonet2', 'mesonet3'];
let archive = 0;

/** NOAA is quick, but keeps only its last 97 pictures of US radar, which is six to eight hours. Iowa State has the archive. */
function usRadar({ view, w, h, end, hours }) {
  const last = floorTo(Math.min(end, Date.now() - 5 * MIN), 5 * MIN); // the newest scan is five to nine minutes old
  const rowOf = Array.from({ length: h }, (_, j) => {
    const n = latOf(view.y0), s = latOf(view.y1);
    return Math.min(h - 1, Math.floor((n - latOf(view.y0 + (view.y1 - view.y0) * (j + 0.5) / h)) / (n - s) * h));
  });
  const recent = (t) => Date.now() - t < 6 * HOUR;
  return {
    times: between(last - hours * HOUR, last, spacing(hours)), atOnce: 3, server: (t) => (recent(t) ? 'NOAA' : 'Iowa State'), credit: 'NOAA and Iowa State radar',
    async load(t, signal) {
      if (recent(t)) {
        const blob = await picture(wms('https://nowcoast.noaa.gov/geoserver/observations/weather_radar/ows', {
          LAYERS: 'conus_base_reflectivity_mosaic', SRS: 'EPSG:3857', BBOX: metres(view), WIDTH: w, HEIGHT: h, FORMAT: 'image/png', TRANSPARENT: 'true', TIME: iso(t),
        }), signal);
        const bitmap = await createImageBitmap(blob);
        return decode(pixels(w, h, (ctx) => ctx.drawImage(bitmap, 0, 0)), NOAA);
      }
      const box = [lonOf(view.x0), latOf(view.y1), lonOf(view.x1), latOf(view.y0)].map((d) => d.toFixed(4)).join();
      const turn = archive, blob = await picture(wms(`https://${ARCHIVE[turn]}.agron.iastate.edu/cgi-bin/wms/nexrad/n0q-t.cgi`, {
        LAYERS: 'nexrad-n0q-wmst', SRS: 'EPSG:4326', BBOX: box, WIDTH: w, HEIGHT: h, FORMAT: 'image/png', TRANSPARENT: 'TRUE', TIME: iso(t),
      }), signal).catch((error) => {
        if (archive === turn && !signal.aborted) archive = (turn + 1) % ARCHIVE.length;
        throw error;
      });
      const bitmap = await createImageBitmap(blob);
      const flat = decode(pixels(w, h, (ctx) => ctx.drawImage(bitmap, 0, 0)), IOWA);
      const out = new Uint8Array(w * h); // its rows are evenly spaced in latitude: move each to its place on this map
      for (let j = 0; j < h; j++) out.set(flat.subarray(rowOf[j] * w, (rowOf[j] + 1) * w), j * w);
      return out;
    },
  };
}

/** Everywhere else: RainViewer's worldwide mosaic, which goes back two hours. */
async function worldRadar({ view, w, h }) {
  const { host, radar } = await getJson('https://api.rainviewer.com/public/weather-maps.json', { limit: LIMIT });
  const paths = new Map(radar.past.map((f) => [f.time * 1000, f.path]));
  const z = Math.max(0, Math.min(7, Math.round(Math.log2(w / (view.x1 - view.x0) / 256)))), n = 2 ** z;
  const tiles = [];
  for (let y = Math.max(0, Math.floor(view.y0 * n)); y < Math.min(n, view.y1 * n); y++) {
    for (let x = Math.floor(view.x0 * n); x < view.x1 * n; x++) tiles.push([x, y]);
  }
  const px = (x) => (x / n - view.x0) / (view.x1 - view.x0) * w, py = (y) => (y / n - view.y0) / (view.y1 - view.y0) * h;
  return {
    times: [...paths.keys()], atOnce: 2, credit: 'RainViewer radar', short: true,
    async load(t, signal) {
      const bitmaps = await Promise.all(tiles.map(async ([x, y]) => createImageBitmap(await picture(`${host}${paths.get(t)}/256/${z}/${(x % n + n) % n}/${y}/2/0_0.png`, signal))));
      return decode(pixels(w, h, (ctx) => bitmaps.forEach((b, i) => {
        const [x, y] = tiles[i];
        ctx.drawImage(b, px(x), py(y), px(x + 1) - px(x), py(y + 1) - py(y));
      })), RAINVIEWER);
    },
  };
}

/** NOAA's GOES satellites through NASA: true colour by day, infrared cloud over city lights by night. */
async function satellite({ view, w, h, end, hours }) {
  const { lon } = middle(view);
  if (lon < -175 || lon > -25) throw new Error('Satellite pictures cover the Americas only.');
  const layer = lon < -105 ? 'GOES-West_ABI_GeoColor' : 'GOES-East_ABI_GeoColor';
  const from = floorTo(end - hours * HOUR, 10 * MIN);
  // Newest pictures appear 30 to 80 minutes late, so look a little further back than asked.
  const list = await getText(`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/${layer}/default/GoogleMapsCompatible_Level7/all/${iso(from - 90 * MIN)}--${iso(end)}.xml`, { limit: LIMIT });
  const spans = /<Domain>([^<]*)<\/Domain>/.exec(list)?.[1].split(',') ?? [];
  const all = spans.flatMap((s) => {
    const [a, b = a] = s.split('/');
    return a ? between(Date.parse(a), Date.parse(b), 10 * MIN) : [];
  });
  const last = all[all.length - 1], every = hours > 12 ? 2 : 1;
  const times = all.filter((t, i) => last - t <= hours * HOUR && (all.length - 1 - i) % every === 0);
  if (!times.length) throw new Error('No satellite pictures for that time. They are kept for about three months.');
  return {
    times, atOnce: 4, credit: 'NOAA GOES satellite via NASA', photo: true,
    async load(t, signal) {
      const photo = await picture(wms('https://gibs.earthdata.nasa.gov/wms/epsg3857/best/wms.cgi', {
        LAYERS: layer, SRS: 'EPSG:3857', BBOX: metres(view), WIDTH: w, HEIGHT: h, FORMAT: 'image/jpeg', TIME: iso(t),
      }), signal);
      return await isBlack(photo) ? null : photo; // the newest times are listed before their pictures exist
    },
  };
}

async function isBlack(photo) {
  const small = await createImageBitmap(photo, { resizeWidth: 64, resizeHeight: 64, resizeQuality: 'medium' });
  return pixels(64, 64, (ctx) => ctx.drawImage(small, 0, 0)).data.every((v, i) => i % 4 === 3 || v < 3);
}

// ---------------------------------------------------------------- playing

const keyOf = (q) => [q.layer, q.view.key, q.w, q.h, q.end, q.hours].join('|');
const planFor = async (q) => (q.layer === 'satellite' ? satellite(q) : inLower48(middle(q.view)) ? usRadar(q) : worldRadar(q));

export const ENOUGH = 6; // pictures to have before a loop starts to move

export class Loop {
  constructor(overlay, onChange) {
    Object.assign(this, { overlay, onChange, frames: [], at: 0, key: '', plans: {} });
  }

  /** The plan for `q`, with the pictures that are here already in `ready`, or null where there is none. The last plan for each layer is kept, for when someone comes back to it. */
  planned(q) {
    const key = keyOf(q), last = this.plans[q.layer];
    if (last?.key === key) return last;
    last?.control.abort();
    const mine = this.plans[q.layer] = { key, control: new AbortController(), ready: new Map(), since: performance.now(), plan: planFor(q) };
    mine.plan.catch(() => this.forget(q, mine));
    return mine;
  }

  /** Ask again next time. */
  forget({ layer }, plan) { if (this.plans[layer] === plan) delete this.plans[layer]; }

  /** Have the newest picture ready for when someone asks for this loop. `q` is the same as for `open`. */
  async prepare(q) {
    const key = keyOf(q);
    if (this.key === key || this.plans[q.layer]?.key === key) return;
    const mine = this.planned(q), { ready, control: { signal } } = mine;
    try {
      const { times, load } = await mine.plan;
      for (const t of [...times].reverse()) {
        const data = load(t, signal);
        ready.set(t, data);
        if (await data) return;
      }
    } catch { this.forget(q, mine); }
  }

  close() {
    this.control?.abort();
    clearTimeout(this.soon);
    Object.assign(this, { frames: [], plan: null, key: '', error: null, drawn: null, ahead: false });
  }

  /** `q`: { layer, view, w, h, end, hours, live }. Keeps its place in time when only the view changes, and its pictures when only the time does. */
  async open(q) {
    const key = keyOf(q);
    if (key === this.key) return;
    const { q: was, frames } = this, same = was?.layer === q.layer;
    const keep = same && was.hours === q.hours && this.at < frames.length - 1 ? this.time : null;
    const have = new Map(same && was.view === q.view && was.w === q.w && was.h === q.h ? frames.map((f) => [f.t, f.data]) : []);
    const filling = this.filling && same;
    this.close();
    const control = this.control = new AbortController(), { plan: coming, ready, since } = this.planned(q);
    Object.assign(this, { key, q, filling, ready, since, loading: true });
    this.onChange();
    try {
      const plan = await orAnew(coming, since, control.signal, () => planFor(q));
      if (control.signal.aborted) return;
      this.plan = plan;
      this.frames = plan.times.map((t) => ({ t, data: have.get(t) ?? null, tries: 0 }));
      this.at = this.frames.length - 1;
      if (keep) this.at = this.frames.reduce((best, f, i) => (Math.abs(f.t - keep) < Math.abs(this.frames[best].t - keep) ? i : best), 0);
    } catch (error) {
      if (control.signal.aborted) return;
      this.error = error;
    }
    this.loading = false;
    this.show(this.at);
    if (!thrifty()) this.soon = setTimeout(() => { this.ahead = true; this.pump(); }, 700); // most people want to see it move
  }

  get time() { return this.frames[this.at]?.t; }
  get waiting() { return this.loading || (this.frames.length > 0 && !this.frames[this.at].data); }
  get loaded() { return this.frames.filter((f) => f.data).length; }
  get coming() { return Boolean(this.filling) && this.frames.some((f) => !f.data && f.tries < 3); }

  show(i) {
    this.at = Math.max(0, Math.min(this.frames.length - 1, i));
    const frame = this.frames[this.at];
    if (frame?.data) this.draw(frame);
    this.pump();
    this.onChange();
  }

  /** Load the whole loop, not just the frame on screen. */
  fill() { this.filling = true; this.pump(); }

  /** Step to the next frame that has loaded, wrapping at the end. */
  next() {
    const n = this.frames.length;
    for (let k = 1; k <= n; k++) {
      const i = (this.at + k) % n;
      if (this.frames[i].data) return this.show(i);
    }
  }

  /** The frame on screen first, then every eighth, fourth, second and last, newest to oldest. */
  *order() {
    yield this.at;
    if (!this.filling && !this.ahead) return;
    for (const gap of [8, 4, 2, 1]) for (let i = this.frames.length - 1; i >= 0; i -= gap) yield i;
  }

  /** Load what comes next, with no more than `atOnce` requests at a time to each server. */
  pump() {
    const { plan, frames } = this;
    if (!plan || !frames.length) return;
    const count = (test) => frames.filter(test).length, server = plan.server ?? (() => '');
    for (const i of this.order()) {
      const f = frames[i];
      if (i !== this.at && !this.filling && count((g) => g.busy || g.data || g.tries) >= ENOUGH) return;
      if (f.data || f.busy || f.resting || f.tries === 3) continue;
      if (count((g) => g.busy && server(g.t) === server(f.t)) < plan.atOnce) this.load(f);
    }
  }

  async load(frame) {
    const { control, plan, ready, since } = this, early = !frame.tries && ready.has(frame.t), anew = () => plan.load(frame.t, control.signal);
    frame.busy = true;
    try {
      frame.data = await (early ? orAnew(ready.get(frame.t), since, control.signal, anew) : anew());
      if (ready.has(frame.t) || ready.size < ENOUGH + 2) ready.set(frame.t, frame.data);
    } catch (error) {
      if (control.signal.aborted) return;
      frame.tries++;
      frame.resting = true; // a busy server is not helped by asking again at once
      setTimeout(() => { frame.resting = false; this.pump(); }, 800 * frame.tries);
      console.warn('Loop frame failed to load:', error);
    }
    frame.busy = false;
    if (control.signal.aborted) return;
    if (!frame.data && !frame.tries) { // nothing was taken at that time: leave it out of the loop
      const i = this.frames.indexOf(frame);
      this.frames.splice(i, 1);
      if (!this.frames.length) this.error = new Error('No satellite pictures for that time. They are kept for about three months.');
      return this.show(this.at > i || this.at >= this.frames.length ? this.at - 1 : this.at);
    }
    if (frame.tries === 3 && frame === this.frames[this.at]) this.error = new Error('This picture did not load.');
    if (frame === this.frames[this.at] && frame.data) this.draw(frame);
    this.pump();
    this.onChange();
  }

  async draw(frame) {
    const { view, w, h } = this.q;
    if (this.drawn === frame) return;
    this.drawn = frame;
    if (this.plan.photo) {
      const bitmap = await createImageBitmap(frame.data);
      if (this.drawn === frame) this.overlay.draw(view, w, h, (ctx) => ctx.drawImage(bitmap, 0, 0, w, h));
      bitmap.close();
      return;
    }
    this.overlay.draw(view, w, h, (ctx) => {
      const image = ctx.createImageData(w, h), out = new Uint32Array(image.data.buffer);
      for (let i = 0; i < out.length; i++) out[i] = PALETTE[frame.data[i]];
      ctx.putImageData(image, 0, 0);
    });
  }
}
