// Reads forecast maps straight from the public model files that Open-Meteo
// publishes on AWS. Only the slice of the file under the current view is
// downloaded, for one hour at a time.

import { OmHttpBackend, LruBlockCache, OmDataType } from '../vendor/om/file-reader.js';
import { LatLonGrid, LambertGrid, OctahedralGrid, latOf, lonOf, mercX, mercY, sample, samplePartial } from './grids.js';

const BUCKET = 'https://openmeteo.s3.amazonaws.com/data_spatial/';
const HOUR = 3600e3;

const quarterDegree = new LatLonGrid({ nx: 1440, ny: 721, lat0: -90, lon0: -180, dLat: 0.25, dLon: 0.25 });
const o1280 = new OctahedralGrid(1280);

/**
 * One entry per file family. `long` is how often (in hours) a run that reaches
 * further ahead is published: the newest run is used as far as it goes, and the
 * last long run fills in the days after it.
 */
const DOMAINS = {
  ecmwf_ifs: { grid: o1280, long: 12 },
  ecmwf_ifs025: { grid: quarterDegree, long: 12 },
  ecmwf_wam: { grid: o1280, long: 12 },
  ncep_hrrr_conus: {
    grid: new LambertGrid({ nx: 1799, ny: 1059, dx: 3000, lat0: 21.137995, lon0: -122.72, parallel: 38.5, centralLon: -97.5, radius: 6371229 }),
    long: 6,
  },
  ncep_nbm_conus: {
    grid: new LambertGrid({ nx: 2345, ny: 1597, dx: 2539.703, lat0: 19.228985, lon0: -126.27699, parallel: 25, centralLon: -95, radius: 6371200 }),
    long: 6,
  },
  ncep_gfs013: { grid: new LatLonGrid({ nx: 3072, ny: 1536, lat0: -89.912125, lon0: -180, dLat: 179.82425 / 1535, dLon: 360 / 3072 }), long: 6 },
  ncep_gfs025: { grid: quarterDegree, long: 6 },
  ncep_gfswave016: { grid: new LatLonGrid({ nx: 2160, ny: 406, lat0: -15, lon0: -180, dLat: 1 / 6, dLon: 1 / 6 }), long: 6 },
};

/**
 * Which files each model draws a layer from, or null when it has no such layer.
 * `span` is the height of the view in degrees; `level` is an air pressure in
 * hPa for wind above the ground, or 0 for wind at the ground.
 */
export const MODELS = {
  ecmwf: {
    name: 'ECMWF', note: '9 km, worldwide',
    domain: (layer, { span = 1, playing, level } = {}) => {
      if (layer === 'waves') return 'ecmwf_wam';
      if (layer === 'smoke') return null;
      if (level) return 'ecmwf_ifs025';
      // ECMWF also publishes a lighter copy: every 25 km and 3 hours instead of 9 km and
      // hourly. It stands in when zoomed far out and while playing, except for rain, whose
      // timing matters and whose files are small.
      const fine = (playing && layer !== 'rain') || navigator.connection?.saveData ? 9 : 24;
      return span > fine && layer !== 'gust' ? 'ecmwf_ifs025' : 'ecmwf_ifs';
    },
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

function runFolder(domain, run) {
  const d = new Date(run);
  return `${BUCKET}${domain}/${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${pad(d.getUTCHours())}00Z/`;
}

function stepsOf(domain, meta) {
  const run = parseTime(meta.reference_time), folder = runFolder(domain, run);
  const times = meta.valid_times.map(parseTime);
  return times.map((t, i) => ({
    t, run,
    url: folder + new Date(t).toISOString().slice(0, 16).replace(':', '') + '.om',
    hours: i ? (t - times[i - 1]) / HOUR : 0, // length of the period that rain totals cover
  }));
}

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`${r.status} from ${url}`);
  return r.json();
}

const timelines = new Map();

/** Every hour a model can show right now, newest run first. Rechecked every 10 minutes. */
export function timeline(domain) {
  const known = timelines.get(domain);
  if (known && Date.now() - known.at < 10 * 60e3) return known.promise;
  const promise = (async () => {
    const latest = await getJson(`${BUCKET}${domain}/latest.json`);
    const steps = stepsOf(domain, latest);
    const newest = steps[0].run, every = DOMAINS[domain].long * HOUR;
    let long = Math.floor(newest / every) * every;
    if (long === newest) return { run: newest, steps };
    for (let tries = 0; tries < 2; tries++, long -= every) {
      try {
        const end = steps[steps.length - 1].t;
        const more = stepsOf(domain, await getJson(`${runFolder(domain, long)}meta.json`)).filter((s) => s.t > end);
        // The first added step may cover a longer period than the gap since `end`; its own length still applies.
        return { run: newest, steps: steps.concat(more) };
      } catch { /* that run was never finished: try the one before */ }
    }
    return { run: newest, steps };
  })();
  promise.catch(() => timelines.delete(domain));
  timelines.set(domain, { at: Date.now(), promise });
  return promise;
}

// ---------------------------------------------------------------- reading

const blocks = new LruBlockCache(32 * 1024, 1200); // up to 40 MB of recently used file blocks
const files = new Map(); // url -> promise of an open file

function openFile(url) {
  let file = files.get(url);
  if (!file) {
    file = new OmHttpBackend({ url, eTagValidation: false, retries: 2 }).asCachedReader(blocks);
    file.catch(() => files.delete(url));
    files.set(url, file);
    if (files.size > 120) {
      const [oldest, old] = files.entries().next().value;
      files.delete(oldest);
      old.then((r) => r.dispose(), () => {});
    }
  }
  return file;
}

async function readVariable(url, name, ranges, signal) {
  const file = await openFile(url);
  const variable = await file.getChildByName(name);
  if (!variable) throw new Error(`${name} is not in ${url}`);
  try {
    return await variable.read({ type: OmDataType.FloatArray, ranges, signal });
  } finally {
    variable.dispose();
  }
}

const lookups = new Map(); // one per (view, grid): expensive to build, reused for every hour

function lookupFor(domain, view, w, h) {
  const key = `${domain}|${view.key}|${w}x${h}`;
  let hit = lookups.get(key);
  if (!hit) {
    hit = DOMAINS[domain].grid.lookup(view, w, h);
    lookups.set(key, hit);
    if (lookups.size > 6) lookups.delete(lookups.keys().next().value);
  }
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

/**
 * One layer for one hour, resampled to a W x H picture of the view.
 * Units are metric throughout: m/s, °C, mm per hour, metres, %.
 */
export async function readLayer({ domain, layer, level, step, view, w, h, signal }) {
  const lookup = lookupFor(domain, view, w, h);
  if (!lookup.ranges) return { value: new Float32Array(w * h).fill(NaN) };
  const get = (name) => readVariable(step.url, name, lookup.ranges, signal);
  const grid = DOMAINS[domain].grid;

  const wind = async () => {
    let a, b;
    if (domain === 'ncep_nbm_conus') {
      const [speed, dir] = await Promise.all([get('wind_speed_10m'), get('wind_direction_10m')]);
      a = new Float32Array(speed.length); b = new Float32Array(speed.length);
      for (let i = 0; i < speed.length; i++) {
        const r = dir[i] * Math.PI / 180;
        a[i] = -speed[i] * Math.sin(r); b[i] = -speed[i] * Math.cos(r);
      }
      return { u: sample(lookup, a), v: sample(lookup, b) };
    }
    const height = level ? `${level}hPa` : '10m';
    [a, b] = await Promise.all([get(`wind_u_component_${height}`), get(`wind_v_component_${height}`)]);
    const u = sample(lookup, a), v = sample(lookup, b);
    if (domain === 'ncep_hrrr_conus') untilt(grid, view, w, h, u, v);
    return { u, v };
  };

  switch (layer) {
    case 'wind': {
      const { u, v } = await wind();
      const value = new Float32Array(u.length);
      for (let i = 0; i < u.length; i++) value[i] = Math.hypot(u[i], v[i]);
      return { value, u, v };
    }
    case 'gust': return { value: sample(lookup, await get('wind_gusts_10m')) };
    case 'temp': return { value: sample(lookup, await get('temperature_2m')) };
    case 'cloud': return { value: sample(lookup, await get('cloud_cover')) };
    case 'waves': return { value: samplePartial(lookup, await get('wave_height')) };
    case 'smoke': return { value: sample(lookup, await get('mass_density_8m')) };
    case 'rain': {
      const [all, snow] = await Promise.all([get('precipitation'), get('snowfall_water_equivalent')]);
      const value = sample(lookup, all), share = sample(lookup, snow);
      const perHour = 1 / Math.max(1, step.hours);
      for (let i = 0; i < value.length; i++) {
        share[i] = value[i] > 0 ? Math.min(1, share[i] / value[i]) : 0;
        value[i] *= perHour;
      }
      return { value, snow: share };
    }
    default: throw new Error(`Unknown layer ${layer}`);
  }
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
