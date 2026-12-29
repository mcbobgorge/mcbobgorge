// Everything known about one spot: forecasts, warnings, tides, past accuracy.

import { HOUR } from './clock.js';

/**
 * Get some JSON. Now and then a reply never comes, so after 8 seconds of silence
 * this asks again, and 16 seconds later once more. The earlier requests keep
 * going, because the connection may only be slow, and the first good reply wins.
 */
function getJson(url, { tries = 3, limit = 60e3 } = {}) {
  const over = new AbortController(), { host } = new URL(url);
  let asked = 0, failed = 0, next, end;
  return new Promise((resolve, reject) => {
    end = setTimeout(() => reject(new Error(`No reply from ${host}`)), limit);
    const ask = async () => {
      const turn = ++asked;
      if (turn < tries) next = setTimeout(ask, 8e3 * turn);
      try {
        const r = await fetch(url, { signal: over.signal });
        if (!r.ok) throw Object.assign(new Error(`${r.status} from ${host}`), { status: r.status });
        const data = await r.json();
        if (r.headers.get('x-saved')) data.saved = +r.headers.get('x-saved'); // our offline copy (see sw.js)
        resolve(data);
      } catch (error) {
        if (over.signal.aborted) return;
        const final = error.status >= 400 && error.status < 500 && error.status !== 429;
        if (final || ++failed === tries) reject(error);
        else if (turn === asked && turn < tries) { clearTimeout(next); next = setTimeout(ask, 800 * turn); }
      }
    };
    ask();
  }).finally(() => { clearTimeout(next); clearTimeout(end); over.abort(); });
}

const query = (base, args) => `${base}?${new URLSearchParams(args)}`;
const at = (lat, lon) => ({ latitude: +lat.toFixed(4), longitude: +lon.toFixed(4) });

/**
 * When each value in a reply is valid. Open-Meteo works in whole hours of
 * universal time but labels them in local whole hours, so in half-hour time zones
 * (India, Nepal, Newfoundland) every label is off by the odd minutes.
 */
const hoursOf = (d) => d.hourly.time.map((s) => (s + d.utc_offset_seconds % 3600) * 1000);

/** Kilometres between two spots. */
export function distance(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180, a = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

// ---------------------------------------------------------------- forecasts

/** The models a place can be compared in. Each keeps its colour everywhere. */
export const POINT_MODELS = [
  { id: 'ecmwf', api: 'ecmwf_ifs', name: 'ECMWF', colour: '#257de0' },
  { id: 'nbm', api: 'ncep_nbm_conus', name: 'NWS blend', colour: '#f47230' },
  { id: 'hrrr', api: 'gfs_hrrr', name: 'HRRR', colour: '#00b894' },
  { id: 'gfs', api: 'gfs_global', name: 'GFS', colour: '#f2a600' },
  { id: 'icon', api: 'icon_seamless', name: 'ICON', colour: '#ee7fac' },
  { id: 'aifs', api: 'ecmwf_aifs025_single', name: 'ECMWF AI', colour: '#008a17' },
];

const FIELDS = {
  temp: 'temperature_2m', feels: 'apparent_temperature', rain: 'precipitation', chance: 'precipitation_probability', snow: 'snowfall', code: 'weather_code',
  cloud: 'cloud_cover', wind: 'wind_speed_10m', gust: 'wind_gusts_10m', dir: 'wind_direction_10m', day: 'is_day',
};

/** Sixteen days, hour by hour, from every model at once. Temperatures are adjusted to the spot's elevation. */
export async function forecast(lat, lon) {
  const d = await getJson(query('https://api.open-meteo.com/v1/forecast', {
    ...at(lat, lon), models: POINT_MODELS.map((m) => m.api).join(), hourly: Object.values(FIELDS).join(), daily: 'sunrise,sunset',
    wind_speed_unit: 'ms', timezone: 'auto', timeformat: 'unixtime', forecast_days: 16,
  }));
  const time = hoursOf(d), models = {};
  for (const { id, api } of POINT_MODELS) {
    const m = Object.fromEntries(Object.entries(FIELDS).map(([key, field]) => [key, d.hourly[`${field}_${api}`] ?? []]));
    m.last = m.temp.findLastIndex((x) => x !== null);
    if (m.last > 0) models[id] = m;
  }
  if (!Object.keys(models).length) throw new Error('No forecast for this spot.');
  const first = POINT_MODELS[0].api;
  return {
    zone: d.timezone, elevation: d.elevation, time, models, saved: d.saved, at: d.saved ?? Date.now(),
    sun: d.daily.time.map((_, i) => ({ up: d.daily[`sunrise_${first}`][i] * 1000, down: d.daily[`sunset_${first}`][i] * 1000 })),
  };
}

/** How far a spot stands above the land 5 km around it, in metres: hundreds on a summit, about zero in a town. */
async function standsAbove(lat, lon) {
  const ring = Array.from({ length: 8 }, (_, i) => i * Math.PI / 4).map((a) => at(lat + 5 / 111.2 * Math.cos(a), lon + 5 / 111.2 / Math.cos(lat * Math.PI / 180) * Math.sin(a)));
  const spots = [at(lat, lon), ...ring];
  const { elevation: [here, ...around] } = await getJson(query('https://api.open-meteo.com/v1/elevation', { latitude: spots.map((p) => p.latitude).join(), longitude: spots.map((p) => p.longitude).join() }));
  return here - around.reduce((sum, h) => sum + h, 0) / around.length;
}

const PRESSURES = [1000, 925, 850, 700, 600, 500, 400, 300, 250]; // hPa, from the lowlands up

/**
 * Wind in open air at a summit's own height, worked out from the pressure levels
 * either side of it. Models smooth mountains away, so their surface wind reads
 * far too low up there. Adds `ridge` and `ridgeDir` to each model that has it;
 * resolves to false, with nothing added, where the spot is not a summit or ridge.
 */
export async function addRidgeWind(data, lat, lon) {
  if (data.elevation < 500 || await standsAbove(lat, lon) < 300) return false;
  const from = { ecmwf: 'ecmwf_ifs025', hrrr: 'gfs_hrrr', gfs: 'gfs_global', icon: 'icon_seamless' };
  const usual = 1013.25 * (1 - data.elevation / 44330) ** 5.255, k = PRESSURES.findIndex((p) => p <= usual); // the pressure to expect here
  const levels = PRESSURES.slice(Math.max(0, k - 2), k + 2);
  const d = await getJson(query('https://api.open-meteo.com/v1/forecast', {
    ...at(lat, lon), models: Object.values(from).join(), wind_speed_unit: 'ms', timezone: 'auto', timeformat: 'unixtime', forecast_days: 16,
    hourly: levels.flatMap((l) => [`wind_speed_${l}hPa`, `wind_direction_${l}hPa`, `geopotential_height_${l}hPa`]).join(),
  }));
  const row = new Map(hoursOf(d).map((t, i) => [t, i]));
  for (const [id, api] of Object.entries(from)) {
    const m = data.models[id];
    if (!m) continue;
    const [speed, dir, height] = ['wind_speed', 'wind_direction', 'geopotential_height'].map((name) => levels.map((l) => d.hourly[`${name}_${l}hPa_${api}`] ?? []));
    const wind = data.time.map((t) => {
      const i = row.get(t), hi = Math.max(1, levels.findIndex((_, j) => j === levels.length - 1 || height[j][i] >= data.elevation)), lo = hi - 1;
      if ([speed[lo][i], speed[hi][i], height[lo][i], height[hi][i]].some((x) => x === null || x === undefined)) return null;
      const f = Math.max(0, Math.min(1, (data.elevation - height[lo][i]) / (height[hi][i] - height[lo][i])));
      const part = (trig) => [lo, hi].map((j) => speed[j][i] * trig(dir[j][i] * Math.PI / 180)).reduce((a, b) => a * (1 - f) + b * f);
      return [part(Math.sin), part(Math.cos)];
    });
    m.ridge = wind.map((w) => w && Math.hypot(...w));
    m.ridgeDir = wind.map((w) => w && (Math.atan2(...w) * 180 / Math.PI + 360) % 360);
  }
  return true;
}

// ---------------------------------------------------------------- warnings

/** Warnings arrive wrapped at 69 characters. Join each paragraph up again, but keep the breaks before list items. */
const unwrap = (text) => text.replace(/[ \t]*\n(?!\s*\n|\s*[*•-] )(?<!\n\s*\n)[ \t]*/g, ' ');

/** National Weather Service warnings in force here. Empty outside the US. */
export async function alerts(lat, lon) {
  const d = await getJson(`https://api.weather.gov/alerts/active?point=${+lat.toFixed(4)},${+lon.toFixed(4)}`);
  const rank = { Extreme: 0, Severe: 1, Moderate: 2, Minor: 3 };
  return d.features.map(({ properties: p }) => ({
    event: p.event, from: Date.parse(p.onset ?? p.effective), to: Date.parse(p.ends ?? p.expires), severity: p.severity,
    text: [p.description, p.instruction].filter(Boolean).map(unwrap).join('\n\n'), office: p.senderName,
  })).sort((a, b) => (rank[a.severity] ?? 4) - (rank[b.severity] ?? 4));
}

// ---------------------------------------------------------------- sea

/** Waves for the nearest patch of sea, or null when there is none within 25 km. */
export async function waves(lat, lon) {
  const fields = { height: 'wave_height', period: 'wave_period', dir: 'wave_direction', swell: 'swell_wave_height', swellPeriod: 'swell_wave_period', swellDir: 'swell_wave_direction', water: 'sea_surface_temperature' };
  const d = await getJson(query('https://marine-api.open-meteo.com/v1/marine', {
    ...at(lat, lon), hourly: Object.values(fields).join(), timezone: 'auto', timeformat: 'unixtime', forecast_days: 8,
  }));
  if (d.hourly.wave_height.every((x) => x === null) || distance(lat, lon, d.latitude, d.longitude) > 25) return null;
  return { time: hoursOf(d), ...Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, d.hourly[f]])) };
}

let stations;

/** Highs and lows from NOAA's nearest tide station, or null when none is within 40 km. */
export async function tides(lat, lon) {
  stations ??= getJson(new URL('../data/tide-stations.json', import.meta.url).href);
  let best = null;
  try {
    for (const [id, name, y, x] of await stations) {
      if (Math.abs(y - lat) > 0.5) continue;
      const km = distance(lat, lon, y, x);
      if (km < (best?.km ?? 40)) best = { id, name, km };
    }
  } catch (error) { stations = null; throw error; }
  if (!best) return null;
  const today = new Date(Date.now() - 24 * HOUR).toISOString().slice(0, 10).replaceAll('-', '');
  const d = await getJson(query('https://api.tidesandcurrents.noaa.gov/api/prod/datagetter', {
    product: 'predictions', datum: 'MLLW', station: best.id, interval: 'hilo', units: 'metric', time_zone: 'gmt', format: 'json', begin_date: today, range: 240, application: 'weather_page',
  }));
  if (!d.predictions?.length) return null;
  return { ...best, points: d.predictions.map((p) => ({ t: Date.parse(p.t.replace(' ', 'T') + 'Z'), v: +p.v, high: p.type === 'H' })) };
}

// ---------------------------------------------------------------- past accuracy

/** The reading nearest each whole hour at a weather station: hour -> { temp, wind } in °C and m/s. */
async function readings(station) {
  const d = await getJson(`https://api.weather.gov/stations/${station}/observations?limit=500`, { tries: 2, limit: 30e3 }); // the next station will do
  const hours = new Map();
  for (const { properties: p } of d.features) {
    const t = Date.parse(p.timestamp), hour = Math.round(t / HOUR) * HOUR, off = Math.abs(t - hour);
    if (off > 15 * 60e3) continue;
    const seen = hours.get(hour) ?? hours.set(hour, {}).get(hour);
    const keep = (key, value) => { if (value !== null && !(seen[`${key}Off`] <= off)) { seen[key] = value; seen[`${key}Off`] = off; } };
    keep('temp', p.temperature.value);
    keep('wind', p.windSpeed.value === null ? null : p.windSpeed.value / 3.6);
  }
  return hours;
}

/**
 * How far off each model's day-ahead forecast has been lately at the nearest
 * station that reports often enough. US only: it needs National Weather Service readings.
 */
export async function accuracy(lat, lon) {
  const point = await getJson(`https://api.weather.gov/points/${+lat.toFixed(4)},${+lon.toFixed(4)}`);
  const near = (await getJson(point.properties.observationStations)).features
    .map(({ properties: p, geometry: { coordinates: [x, y] } }) => ({ id: p.stationIdentifier, name: p.name, lat: y, lon: x, km: distance(lat, lon, y, x), height: p.elevation?.value }))
    .sort((a, b) => a.km - b.km).slice(0, 5);
  for (const station of near) {
    const seen = await readings(station.id).catch(() => new Map());
    const good = [...seen].filter(([, r]) => r.temp !== undefined);
    if (good.length < 48) continue;
    const d = await getJson(query('https://previous-runs-api.open-meteo.com/v1/forecast', {
      ...at(station.lat, station.lon), models: POINT_MODELS.map((m) => m.api).join(), hourly: 'temperature_2m_previous_day1,wind_speed_10m_previous_day1',
      wind_speed_unit: 'ms', timeformat: 'unixtime', timezone: 'GMT', past_days: 7, forecast_days: 1,
    }));
    const row = new Map(d.hourly.time.map((s, i) => [s * 1000, i]));
    const score = (field, key) => {
      let n = 0, miss = 0, lean = 0;
      for (const [t, r] of seen) {
        const said = field?.[row.get(t)];
        if (r[key] === undefined || said === undefined || said === null) continue;
        n++; miss += Math.abs(said - r[key]); lean += said - r[key];
      }
      return n >= 40 ? { n, miss: miss / n, lean: lean / n } : null;
    };
    const models = POINT_MODELS.map((m) => ({
      ...m, temp: score(d.hourly[`temperature_2m_previous_day1_${m.api}`], 'temp'), wind: score(d.hourly[`wind_speed_10m_previous_day1_${m.api}`], 'wind'),
    })).filter((m) => m.temp);
    if (!models.length) continue;
    const times = good.map(([t]) => t);
    return { station, models, days: (Math.max(...times) - Math.min(...times)) / (24 * HOUR) };
  }
  return null;
}

// ---------------------------------------------------------------- search

const STATES = Object.fromEntries('AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming'
  .split(',').map((s) => [s.slice(0, 2), s.slice(3)]));

/**
 * Places matching some text, best guess first, or the spot itself when the text
 * is a pair of coordinates. "Portland, ME" and "mt whitney" work too. `near` is
 * the middle of the map: { lat, lng }.
 */
export async function search(text, near) {
  const pair = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*°?\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*°?\s*$/.exec(text);
  if (pair && Math.abs(pair[1]) <= 85 && Math.abs(pair[2]) <= 180) return [{ name: `${pair[1]}, ${pair[2]}`, detail: 'Coordinates', lat: +pair[1], lon: +pair[2] }];
  const [name, region = ''] = text.trim().replace(/^mt\.?\s+/i, 'mount ').toLowerCase().split(/\s*,\s*/);
  const within = (STATES[region.toUpperCase()] ?? region).toLowerCase();
  const d = await getJson(query('https://geocoding-api.open-meteo.com/v1/search', { name, count: 60, language: 'en', format: 'json' }));
  const found = (d.results ?? []).filter((r) => [r.admin1, r.admin2, r.country, r.country_code].some((x) => x?.toLowerCase().startsWith(within)));
  const peak = (r) => /^(MT|PK|HLL|RDGE)$/.test(r.feature_code);
  const plain = (x) => x.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  // Nearest first, but size shrinks the distance, so big cities, tall peaks and national parks are found from anywhere.
  const far = (r) => {
    const size = peak(r) ? r.elevation / 500 : / National Park/.test(r.name) ? 20 : ((r.population ?? 0) / 2000) * (/^PPL[AC]$/.test(r.feature_code) ? 3 : 1);
    const odds = (plain(r.name) === plain(name) ? 1 : 4) * (/^(AIR|DAM|BLDG)/.test(r.feature_code) ? 3 : 1);
    return ((distance(near.lat, near.lng, r.latitude, r.longitude) + 10) / Math.max(1, size)) * odds;
  };
  const places = found.sort((a, b) => far(a) - far(b)).map((r) => {
    const land = /^(PRK|RSV|MT|MTS|PK|PKS|RDGE|HLL|LK|VAL|CNYN|BCH|TRL|CAPE|ISL)$/.test(r.feature_code);
    return {
      name: r.name, lat: r.latitude, lon: r.longitude, height: peak(r) ? r.elevation : null,
      detail: [land ? r.admin2 : null, r.admin1, r.country_code === 'US' ? null : r.country].filter(Boolean).join(', '),
    };
  });
  return places.filter((p, i) => places.findIndex((q) => q.name === p.name && q.detail === p.detail) === i).slice(0, 10);
}
