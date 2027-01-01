// Reads forecast maps straight from the public model files that Open-Meteo
// publishes on AWS. Only the slice under the current view is downloaded.
//
// Every run is published twice, with the same numbers. `data_spatial` has one
// file per hour: quick for a single map. `data_run` has one file per variable,
// with the hours of each place side by side: a view's whole forecast takes fewer
// bytes there than two single hours do, so that is where moving through time
// comes from.

import { OmDataType, OmFileReader, initWasm } from '../vendor/om/file-reader.js';
import { Reading, fileAt, open, published, unpack } from './files.js';
import { LatLonGrid, LambertGrid, OctahedralGrid, latOf, lonOf, mercX, mercY, sample, samplePartial } from './grids.js';
import { bucket, getJson, warmUp } from './net.js';

const HOUR = 3600e3;
initWasm().catch(() => {}); // the unpacker, ready before the first numbers arrive; if it fails, the first read says so

const quarterDegree = new LatLonGrid({ nx: 1440, ny: 721, lat0: -90, lon0: -180, dLat: 0.25, dLon: 0.25 });
const o1280 = new OctahedralGrid(1280);

/**
 * One entry per file family. `long` is how often (in hours) a run that reaches
 * further ahead is published: the newest run is used as far as it goes, and the
 * last long run fills in the days after it. `end` is how many bytes to fetch first
 * from the end of an hour's file, where it lists what is where, and `tail` the same
 * for a whole-run file. Where that is a lot, `lists` narrows it down. Families
 * without a `tail` publish whole runs only every third hour, too seldom to rely on.
 * `every` and `late` say how often there is a run and how long it takes to come
 * out, in hours, and `apart` is from one hour's file to the next: enough to guess
 * which files will be needed.
 */
const DOMAINS = {
  ecmwf_ifs: { grid: o1280, long: 12, end: 100e3, tail: 4e3, every: 6, late: 6.3, apart: 1 },
  ecmwf_ifs025: { grid: quarterDegree, long: 12, end: 20e3, lists: [176e3, 125e3], tail: 24e3, every: 6, late: 7.8, apart: 3 },
  ecmwf_wam: { grid: o1280, long: 12, end: 36e3, tail: 4e3, every: 6, late: 6.2, apart: 1 },
  ncep_hrrr_conus: {
    grid: new LambertGrid({ nx: 1799, ny: 1059, dx: 3000, lat0: 21.137995, lon0: -122.72, parallel: 38.5, centralLon: -97.5, radius: 6371229 }),
    long: 6, end: 116e3, every: 1, late: 1.5, apart: 1,
  },
  ncep_nbm_conus: {
    grid: new LambertGrid({ nx: 2345, ny: 1597, dx: 2539.703, lat0: 19.228985, lon0: -126.27699, parallel: 25, centralLon: -95, radius: 6371200 }),
    long: 6, end: 76e3, every: 1, late: 1, apart: 1,
  },
  ncep_gfs013: { grid: new LatLonGrid({ nx: 3072, ny: 1536, lat0: -89.912125, lon0: -180, dLat: 179.82425 / 1535, dLon: 360 / 3072 }), long: 6, end: 124e3, tail: 4e3, every: 6, late: 5.25, apart: 1 },
  ncep_gfs025: { grid: quarterDegree, long: 6, end: 50e3, tail: 4e3, every: 6, late: 5.8, apart: 1 },
  ncep_gfswave016: { grid: new LatLonGrid({ nx: 2160, ny: 406, lat0: -15, lon0: -180, dLat: 1 / 6, dLon: 1 / 6 }), long: 6, end: 24e3, tail: 4e3, every: 6, late: 5.2, apart: 1 },
};

/**
 * Which files each model draws a layer from, or null when it has no such layer.
 * `span` is the height of the view in degrees; `level` is an air pressure in
 * hPa for wind above the ground, or 0 for wind at the ground.
 */
export const MODELS = {
  ecmwf: {
    name: 'ECMWF', note: '9 km, worldwide',
    domain: (layer, { span = 1, level } = {}) => {
      if (layer === 'waves') return 'ecmwf_wam';
      if (layer === 'smoke') return null;
      // ECMWF also publishes a lighter copy, every 25 km and 3 hours instead of 9 km and hourly. Zoomed far out, that will do.
      return level || (span > (navigator.connection?.saveData ? 9 : 24) && layer !== 'gust') ? 'ecmwf_ifs025' : 'ecmwf_ifs';
    },
    /** It also stands in while the 9 km map loads. Not for rain, whose timing matters, and there is none for gusts. */
    rough: (layer, level) => (!level && ['wind', 'temp', 'cloud'].includes(layer) ? 'ecmwf_ifs025' : null),
  },
  nbm: {
    name: 'NWS blend', note: '2.5 km, US',
    domain: (layer, { level } = {}) => (layer === 'waves' || layer === 'smoke' || level ? null : 'ncep_nbm_conus'),
  },
  hrrr: {
    name: 'HRRR', note: '3 km, US, 2 days',
    domain: (layer) => (layer === 'waves' ? null : 'ncep_hrrr_conus'),
  },
  gfs: {
    name: 'GFS', note: '13 km, worldwide',
    domain: (layer, { level } = {}) => (layer === 'smoke' ? null : level ? 'ncep_gfs025' : { waves: 'ncep_gfswave016', gust: 'ncep_gfs025' }[layer] ?? 'ncep_gfs013'),
  },
};

// ---------------------------------------------------------------- runs

const pad = (n) => String(n).padStart(2, '0');
const parseTime = (s) => Date.parse(s.length === 17 ? s.replace('Z', ':00Z') : s);

function runFolder(kind, domain, run) {
  const d = new Date(run);
  return `${kind}/${domain}/${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${pad(d.getUTCHours())}00Z/`;
}

const hourFile = (t) => `${new Date(t).toISOString().slice(0, 16).replace(':', '')}.om`;

/** The hours of one run that hold a layer. Each has the number of hours that its rain covers. */
function stepsOf(domain, meta, layer) {
  const run = parseTime(meta.reference_time), folder = runFolder('data_spatial', domain, run), times = meta.valid_times.map(parseTime), steps = [];
  times.forEach((t, i) => {
    let hours = i ? (t - times[i - 1]) / HOUR : 0;
    // Rain adds up since the hour before, so a run has none for its first moment. Two other layers start late too.
    if (t === run && (layer === 'rain' || (layer === 'gust' && domain === 'ecmwf_ifs') || (layer === 'cloud' && domain === 'ncep_gfs013'))) return;
    // Two days ahead, the NWS blend goes from hourly to every 3 hours. From there on it gives rain in totals of 6 hours, up to 0, 6, 12 and 18 UTC.
    if (layer === 'rain' && domain === 'ncep_nbm_conus' && t > run + 48 * HOUR) {
      if (t % (6 * HOUR)) return;
      hours = 6;
    }
    steps.push({ t, run, hours, path: folder + hourFile(t) });
  });
  return steps;
}

/** What a model can show: the hours of its newest run and, for the days after it, those of the last long one. */
class Line {
  constructor(domain, latest, long, before) {
    Object.assign(this, { domain, latest, long, before, whole: false, checked: 0, lists: {} });
    this.run = parseTime(latest.reference_time);
    this.end = Math.max(...[latest, long].filter(Boolean).map((meta) => parseTime(meta.valid_times.at(-1))));
  }

  steps(layer) {
    if (!this.lists[layer]) {
      const steps = this.lists[layer] = stepsOf(this.domain, this.latest, layer), end = steps.at(-1).t;
      if (this.long) steps.push(...stepsOf(this.domain, this.long, layer).filter((s) => s.t > end));
    }
    return this.lists[layer];
  }

  /** How many hours one of its runs has in all. */
  count(run) { return (run === this.run ? this.latest : this.long).valid_times.length; }

  same(latest) { return latest.reference_time === this.latest.reference_time && latest.valid_times.length === this.latest.valid_times.length; }
}

/** Tells the map that a model's list of hours has changed: event "hours". */
export const news = new EventTarget();

const STORE = 'weather-hours', OLD = 24 * HOUR; // lists are kept on this device for the next visit
const lines = new Map(); // domain -> Line
const asking = new Map(); // domain -> promise
const refused = new Map(); // domain -> when asking last failed
let saved;
try { saved = JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch { saved = {}; /* first visit, or storage is off */ }

/**
 * What is known of a model's hours this instant, or null. That can be the list of
 * the last visit while a newer one is on its way. Its `whole` is false as long as
 * the days after the newest run may be missing.
 */
export function hoursOf(domain) {
  if (!lines.has(domain) && saved[domain]) {
    const { latest, long } = saved[domain];
    if (Date.now() - parseTime(latest.reference_time) < OLD) lines.set(domain, Object.assign(new Line(domain, latest, long), { whole: true }));
  }
  return lines.get(domain) ?? null;
}

/** Every hour a model can show right now, newest run first. Looked up again after 10 minutes. */
export function timeline(domain) {
  const line = hoursOf(domain);
  if (line?.whole && Date.now() - line.checked < 10 * 60e3) return Promise.resolve(line);
  if (Date.now() - refused.get(domain) < 20e3) return line ? Promise.resolve(line) : Promise.reject(new Error('The list of hours did not load.'));
  if (!asking.has(domain)) {
    asking.set(domain, lookUp(domain).catch((error) => {
      refused.set(domain, Date.now());
      if (!line) throw error;
      return line; // the list we have still holds
    }).finally(() => asking.delete(domain)));
  }
  return asking.get(domain);
}

/** Ask again at once, whatever happened before. */
export const forgive = () => refused.clear();

async function lookUp(domain) {
  const every = DOMAINS[domain].long * HOUR, before = lines.get(domain);
  const latest = await getJson(bucket(`data_spatial/${domain}/latest.json`)), newest = parseTime(latest.reference_time);
  // Four times a day the newest NWS blend run goes on hour by hour past 2 days, but most of those hours hold little besides rain. So they come from the run before.
  const near = latest.valid_times.filter((t) => parseTime(t) <= newest + 48 * HOUR);
  if (domain === 'ncep_nbm_conus' && latest.valid_times.length > near.length + 100) latest.valid_times = near;
  const same = before?.same(latest);
  let run = Math.floor(newest / every) * every, long = null;
  if (run !== newest) {
    if (before?.long && parseTime(before.long.reference_time) === run) long = before.long;
    // Until the long run is in, the days after the newest one come from the list we had.
    else if (!same) tell(Object.assign(new Line(domain, latest, before?.long, before), { checked: Date.now() }));
    for (let tries = 0; tries < 2 && !long; tries++, run -= every) {
      try {
        long = await getJson(`${bucket(runFolder('data_spatial', domain, run))}meta.json`);
      } catch { /* that run was never finished: try the one before */ }
    }
  }
  if (same && before.whole && before.long?.reference_time === long?.reference_time) {
    const first = !before.checked;
    before.checked = Date.now();
    if (first) news.dispatchEvent(new Event('hours')); // the list of the last visit turns out to be the latest
    return before;
  }
  return tell(Object.assign(new Line(domain, latest, long, same ? before.before : before), { whole: true, checked: Date.now() }));
}

function tell(line) {
  lines.set(line.domain, line);
  if (line.before) line.before.before = null; // one older list is enough
  if (line.whole) {
    const brief = (meta) => meta && { reference_time: meta.reference_time, valid_times: meta.valid_times };
    saved[line.domain] = { latest: brief(line.latest), long: brief(line.long) };
    try { localStorage.setItem(STORE, JSON.stringify(saved)); } catch { /* storage is off: nothing to keep */ }
  }
  news.dispatchEvent(new Event('hours'));
  return line;
}

// ---------------------------------------------------------------- reading

const lookups = new Map(); // one per (view, grid): expensive to build, reused for every hour

function lookupFor({ domain, view, w, h }) {
  const key = `${domain}|${view.key}|${w}x${h}`;
  let hit = lookups.get(key);
  if (!hit) {
    hit = DOMAINS[domain].grid.lookup(view, w, h);
    lookups.set(key, hit);
    if (lookups.size > 10) lookups.delete(lookups.keys().next().value);
  } else { lookups.delete(key); lookups.set(key, hit); } // most recently used goes last
  return hit;
}

/** Wind arrows: these grids are tilted, so turn "grid north" into true north. */
function untilt(grid, view, w, h, u, v) {
  for (let i = 0; i < w; i++) {
    const a = grid.tilt(lonOf(view.x0 + (view.x1 - view.x0) * (i + 0.5) / w));
    const c = Math.cos(a), s = Math.sin(a);
    for (let p = i; p < w * h; p += w) {
      const uu = u[p], vv = v[p];
      u[p] = uu * c + vv * s;
      v[p] = vv * c - uu * s;
    }
  }
}

/** What a layer is made of, by the names in the files. */
function needs({ domain, layer, level }) {
  const height = level ? `${level}hPa` : '10m';
  return {
    wind: domain === 'ncep_nbm_conus' ? ['wind_speed_10m', 'wind_direction_10m'] : [`wind_u_component_${height}`, `wind_v_component_${height}`],
    gust: ['wind_gusts_10m'], temp: ['temperature_2m'], cloud: ['cloud_cover'], waves: ['wave_height'], smoke: ['mass_density_8m'],
    rain: ['precipitation', 'snowfall_water_equivalent'],
  }[layer];
}

/**
 * One layer for one hour, resampled to a W x H picture of the view.
 * Units are metric throughout: m/s, °C, mm per hour, metres, %.
 */
function picture({ domain, layer, view, w, h }, step, lookup, [a, b]) {
  switch (layer) {
    case 'wind': {
      if (domain === 'ncep_nbm_conus') { // it gives speed and direction
        const speed = a, dir = b;
        a = new Float32Array(speed.length); b = new Float32Array(speed.length);
        for (let i = 0; i < speed.length; i++) {
          const r = dir[i] * Math.PI / 180;
          a[i] = -speed[i] * Math.sin(r); b[i] = -speed[i] * Math.cos(r);
        }
      }
      const u = sample(lookup, a), v = sample(lookup, b), value = new Float32Array(u.length);
      if (domain === 'ncep_hrrr_conus') untilt(DOMAINS[domain].grid, view, w, h, u, v);
      for (let i = 0; i < u.length; i++) value[i] = Math.sqrt(u[i] * u[i] + v[i] * v[i]);
      return { value, u, v };
    }
    case 'waves': return { value: samplePartial(lookup, a) };
    case 'rain': {
      const value = sample(lookup, a), share = sample(lookup, b);
      const perHour = 1 / Math.max(1, step.hours);
      for (let i = 0; i < value.length; i++) {
        share[i] = value[i] > 0 ? Math.min(1, share[i] / value[i]) : 0;
        value[i] *= perHour;
      }
      return { value, snow: share };
    }
    default: return { value: sample(lookup, a) };
  }
}

/**
 * A single hour. `scene` is what to draw: { domain, layer, level, view, w, h }. It fails
 * at once if that takes over `most` bytes for each variable, and with `local` if this
 * device did not keep it. `used` is to note the pieces of the file that it took.
 */
export async function readHour(scene, step, { rank, signal, most, local, used }) {
  const lookup = lookupFor(scene);
  if (!lookup.spots) return { value: new Float32Array(scene.w * scene.h).fill(NaN) }; // outside the model's area
  const file = fileAt(step.path, DOMAINS[scene.domain]);
  return picture(scene, step, lookup, await file.use(async () => {
    const root = await open(file, { rank, local });
    return Promise.all(needs(scene).map(async (name) => {
      const variable = await root.getChildByName(name);
      if (!variable) throw new Error(`${name} is not in ${step.path}`);
      const reading = variable.backend = new Reading(file, { rank, signal, local, used, ahead: 4e3 });
      try { return await unpack(variable, reading, lookup, { most }); } finally { variable.dispose(); }
    }));
  }));
}

/** Keep the pieces that were `used` for an hour on this device. */
export const keepHour = ({ domain }, { path }, used) => fileAt(path, DOMAINS[domain]).save(used);

const foreseen = new Set(); // files that were looked up this way: once is enough

/** While a model's list of hours is on its way, look up the files it will most likely lead to. A wrong guess costs next to nothing. */
export function foresee({ domain }, t, rank = { now: 0 }) {
  warmUp(`data_spatial/${domain}/latest.json`);
  const { every, late, apart } = DOMAINS[domain], run = Math.floor((Date.now() / HOUR - late) / every) * every * HOUR, step = apart * HOUR;
  for (const hour of new Set([Math.floor(t / step) * step, Math.ceil(t / step) * step])) {
    const path = runFolder('data_spatial', domain, run) + hourFile(hour);
    if (foreseen.has(path)) continue;
    foreseen.add(path);
    const file = fileAt(path, DOMAINS[domain]);
    file.hurry(rank);
    file.measure().catch(() => {});
  }
}

/** Look up the sizes of all hours of a run at once, which saves a question for each of them. */
export function sizeUp({ path }) {
  const cut = path.lastIndexOf('/') + 1;
  return published(path.slice(0, cut), [path.slice(cut)]);
}

/** About how many bytes the numbers of a single hour take. Only ECMWF's 9 km files are heavy: each ring of a view means a stretch of 1024 points. */
export const hourCost = (scene) => (lookupFor(scene).spots?.length ?? 0) * 4e3 * needs(scene).length;

const DENSITY = { precipitation: 0.4, snowfall_water_equivalent: 0.15, wave_height: 0.4 }; // bytes per number in a whole-run file: 0.75 for most, less for what is often zero or missing

/** Every hour of one run for one scene, from the whole-run files. */
export class Series {
  constructor(scene, line, run) {
    Object.assign(this, { scene, run, lookup: lookupFor(scene), hours: line.count(run), parts: null });
  }

  /** True for a model whose hours can only be had one by one. */
  get lone() { return Boolean(this.lookup.spots && !DOMAINS[this.scene.domain].tail); }

  /** About how many bytes it takes, or Infinity where there are no whole runs or nothing of the model is in view. */
  get cost() {
    const { scene, hours, lookup: { spots, count } } = this;
    if (!spots || this.lone) return Infinity;
    const [{ ranges: [rows] }] = spots, lists = Math.max(spots.length, rows.end - rows.start) * 600;
    return needs(scene).reduce((sum, name) => sum + count * hours * (DENSITY[name] ?? 0.75) + lists, 0);
  }

  async load({ rank, signal, local = false }) {
    const { scene, lookup } = this, { domain } = scene, rings = lookup.spots.length, names = needs(scene), folder = runFolder('data_run', domain, this.run);
    if (!local && !await published(folder, names.map((name) => `${name}.om`))) throw Object.assign(new Error(`${folder} is not complete yet`), { later: 3 * 60e3 });
    this.parts = await Promise.all(names.map((name) => {
      const file = fileAt(`${folder}${name}.om`, { end: DOMAINS[domain].tail });
      return file.use(async () => {
        const reading = new Reading(file, { rank, signal, local, ahead: rings > 1 ? rings * 480 : 0 }); // the lists for neighbouring rings sit side by side
        const variable = await OmFileReader.create(reading);
        try {
          const times = await timesOf(variable), hours = times.length;
          return { reading, hours, at: new Map(times.map((t, i) => [t, i])), values: await unpack(variable, reading, lookup, { hours }) };
        } finally { variable.dispose(); }
      });
    }));
    return this;
  }

  get bytes() { return this.parts.reduce((n, { values }) => n + values.byteLength, 0); }

  has(t) { return this.parts.every(({ at }) => at.has(t)); }

  picture(step) {
    return picture(this.scene, step, this.lookup, this.parts.map(({ at, hours, values }) => {
      const out = new Float32Array(this.lookup.count);
      for (let i = 0, k = at.get(step.t); i < out.length; i++, k += hours) out[i] = values[k];
      return out;
    }));
  }

  /** Keep what it was made of on this device, for the next visit. */
  async save() { for (const { reading: { file, used } } of this.parts) await file.save(used); }
}

/** When each hour of a whole-run file is. Rain and gusts have no value for a run's first moment, so not all files have the same. */
async function timesOf(variable) {
  const child = await variable.getChildByName('time'), [n] = child.getDimensions();
  try {
    if (n !== variable.getDimensions().at(-1)) throw new Error('This file does not say when its hours are.');
    return Array.from(await child.read({ type: child.dataType(), ranges: [{ start: 0, end: n }] }), (s) => Number(s) * 1000);
  } finally { child.dispose(); }
}

/** Where a spot on the map falls in a W x H picture of the view: its cell, or -1 when outside. */
export function cellAt(view, w, h, lat, lon) {
  let x = mercX(lon);
  if (x < view.x0) x += 1; else if (x > view.x1) x -= 1;
  const i = Math.floor((x - view.x0) / (view.x1 - view.x0) * w);
  const j = Math.floor((mercY(lat) - view.y0) / (view.y1 - view.y0) * h);
  return i >= 0 && j >= 0 && i < w && j < h ? j * w + i : -1;
}

export const latSpanOf = (view) => latOf(view.y0) - latOf(view.y1);
