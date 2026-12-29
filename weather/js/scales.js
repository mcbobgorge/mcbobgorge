// Units and map colours. Everything is stored in metric and converted only
// when it is shown.

export const UNITS = {
  temp: {
    F: { label: '°F', of: (c) => c * 9 / 5 + 32, back: (f) => (f - 32) * 5 / 9 },
    C: { label: '°C', of: (c) => c, back: (c) => c },
  },
  wind: {
    mph: { label: 'mph', of: (ms) => ms * 2.236936 },
    kt: { label: 'kt', of: (ms) => ms * 1.943844 },
    'km/h': { label: 'km/h', of: (ms) => ms * 3.6 },
    'm/s': { label: 'm/s', of: (ms) => ms },
  },
  size: {
    US: { rain: 'in', snow: 'in', height: 'ft', rainOf: (mm) => mm / 25.4, snowOf: (cm) => cm / 2.54, heightOf: (m) => m * 3.28084 },
    metric: { rain: 'mm', snow: 'cm', height: 'm', rainOf: (mm) => mm, snowOf: (cm) => cm, heightOf: (m) => m },
  },
};

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compass = (deg) => COMPASS[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];

const rgba = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).concat(hex.length > 7 ? parseInt(hex.slice(7, 9), 16) : 255);

/** A colour ramp as a 1024-entry table, so painting a map is one array read per pixel. */
class Ramp {
  constructor(stops) {
    this.stops = stops.map(([v, hex]) => [v, rgba(hex)]);
    this.min = stops[0][0];
    this.max = stops[stops.length - 1][0];
    this.scale = 1023 / (this.max - this.min);
    this.table = new Uint32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const [r, g, b, a] = this.at(this.min + i / this.scale);
      this.table[i] = (a << 24 | b << 16 | g << 8 | r) >>> 0;
    }
  }

  at(v) {
    const s = this.stops;
    if (v <= s[0][0]) return s[0][1];
    for (let i = 1; i < s.length; i++) {
      if (v <= s[i][0]) {
        const f = (v - s[i - 1][0]) / (s[i][0] - s[i - 1][0]);
        return s[i][1].map((c, k) => Math.round(s[i - 1][1][k] + (c - s[i - 1][1][k]) * f));
      }
    }
    return s[s.length - 1][1];
  }

  /** The colour as one canvas pixel. */
  pack(v) { return this.table[Math.max(0, Math.min(1023, Math.round((v - this.min) * this.scale)))]; }

  css(v) { const [r, g, b, a] = this.at(v); return `rgba(${r},${g},${b},${(a / 255).toFixed(2)})`; }

  gradient(from, to) {
    const n = 24;
    return `linear-gradient(90deg, ${Array.from({ length: n + 1 }, (_, i) => this.css(from + (to - from) * i / n)).join(',')})`;
  }
}

const MPH = 0.44704, FT = 0.3048;
const fromF = (f) => (f - 32) * 5 / 9;

// Paper-white when nothing is happening, darker as it matters more.
const wind = new Ramp([
  [0, '#fafbfc'], [5 * MPH, '#e3edf5'], [10 * MPH, '#c0d8ea'], [15 * MPH, '#94bcdc'], [20 * MPH, '#659ccc'],
  [25 * MPH, '#457fbb'], [30 * MPH, '#3f63a9'], [40 * MPH, '#4e4498'], [50 * MPH, '#6b2f8a'], [60 * MPH, '#8a2170'],
  [75 * MPH, '#a01a4e'], [100 * MPH, '#5c0d28'], [150 * MPH, '#e0963a'], [200 * MPH, '#fbeab0'],
]);
// Blues below freezing, warm colours above it: the freezing line is the edge you can see.
const temp = new Ramp([
  [fromF(-30), '#2f1a5c'], [fromF(-10), '#4d3f98'], [fromF(10), '#5272bf'], [fromF(22), '#83abdd'], [fromF(31.9), '#cfe2f3'],
  [fromF(32.1), '#eff1e4'], [fromF(42), '#f3ecc0'], [fromF(55), '#f5da8e'], [fromF(65), '#f5c062'], [fromF(75), '#f09c47'],
  [fromF(85), '#e2703a'], [fromF(95), '#c93d31'], [fromF(105), '#9b1c2d'], [fromF(120), '#560e20'],
]);
const rain = new Ramp([
  [0, '#b5dcc000'], [0.08, '#b5dcc000'], [0.25, '#b5dcc0b0'], [1, '#7cc296e6'], [2.5, '#3f9f79f2'], [5, '#207a70f5'],
  [10, '#17586f'], [20, '#1b3464'], [40, '#38135a'],
]);
const snow = new Ramp([
  [0, '#dccdee00'], [0.08, '#dccdee00'], [0.25, '#dccdeeb8'], [1, '#bf9fdfe6'], [2.5, '#9869c8f2'], [5, '#7039a5f5'],
  [10, '#4b1e7a'], [20, '#2c0f4e'],
]);
const cloud = new Ramp([[0, '#8d949d00'], [15, '#8d949d14'], [50, '#8d949d80'], [100, '#737b85e0']]);
const waves = new Ramp([
  [0, '#eef6f7'], [2 * FT, '#c3e2e6'], [4 * FT, '#8cc8d2'], [6 * FT, '#55a6ba'], [10 * FT, '#317ea2'], [15 * FT, '#2b5488'],
  [20 * FT, '#3b2f6f'], [30 * FT, '#5a1753'],
]);
const smoke = new Ramp([
  [0, '#efe3cb00'], [4, '#efe3cb00'], [12, '#ecdcbdb0'], [35, '#d9b483e0'], [55, '#bf8a51'], [125, '#94582f'], [250, '#643420'], [500, '#3a1c14'],
]);
export const radar = new Ramp([
  [0, '#cfe5d400'], [9, '#cfe5d400'], [12, '#cfe5d4c0'], [20, '#92cd9eea'], [28, '#4aa565f5'], [36, '#1f7a43'], [40, '#f1d74c'],
  [45, '#f0a43a'], [50, '#de572e'], [55, '#b31f2c'], [62, '#7a1257'], [75, '#efe2f4'],
]);

/** Heights the wind map can show, by the air pressure (hPa) found there. */
export const LEVELS = { 0: 'the ground', 850: [5000, 1500], 700: [10000, 3000], 600: [14000, 4200], 500: [18000, 5500], 300: [30000, 9000] };

const speed = (u) => UNITS.wind[u.wind], heat = (u) => UNITS.temp[u.temp], size = (u) => UNITS.size[u.size];

/**
 * What each map layer is called, how it is coloured, and how its numbers read:
 * `of` converts to the reader's unit, `say` puts a value into words, `flip`
 * names the setting that the legend's unit button changes.
 */
export const LAYERS = {
  wind: { name: 'Wind', ramp: wind, range: [0, 60 * MPH], aloft: [0, 160 * MPH], flip: 'wind', unit: (u) => speed(u).label, of: (v, u) => speed(u).of(v), say: (v, u) => `${Math.round(speed(u).of(v))} ${speed(u).label}` },
  gust: { name: 'Gusts', ramp: wind, range: [0, 60 * MPH], flip: 'wind', unit: (u) => speed(u).label, of: (v, u) => speed(u).of(v), say: (v, u) => `Gusts ${Math.round(speed(u).of(v))} ${speed(u).label}` },
  rain: {
    name: 'Rain and snow', ramp: rain, snow, range: [0, 10.16], flip: 'size', unit: (u) => `${size(u).rain} per hour`, of: (v, u) => size(u).rainOf(v),
    say: (v, u) => (v < 0.08 ? 'Dry' : `${size(u).rainOf(v).toFixed(size(u).rain === 'in' ? 2 : 1)} ${size(u).rain}/h`),
  },
  temp: { name: 'Temperature', ramp: temp, range: [fromF(-10), fromF(110)], flip: 'temp', unit: (u) => heat(u).label, of: (v, u) => heat(u).of(v), say: (v, u) => `${Math.round(heat(u).of(v))}°` },
  cloud: { name: 'Clouds', ramp: cloud, range: [0, 100], unit: () => '% of sky', of: (v) => v, say: (v) => `${Math.round(v)}% cloud` },
  radar: { name: 'Radar', observed: true, ramp: radar, range: [10, 62], words: [['Light', 18], ['Moderate', 37], ['Heavy', 52]] },
  satellite: { name: 'Satellite', observed: true },
  waves: { name: 'Waves', ramp: waves, range: [0, 20 * FT], flip: 'size', unit: (u) => size(u).height, of: (v, u) => size(u).heightOf(v), say: (v, u) => `Waves ${size(u).heightOf(v).toFixed(1)} ${size(u).height}` },
  smoke: { name: 'Smoke', ramp: smoke, range: [0, 250], unit: () => 'µg/m³ near the ground', of: (v) => v, say: (v) => `${Math.round(v)} µg/m³` },
};

/** Round numbers from at or below `lo` to at or above `hi`, in about four steps. */
export function ticks(lo, hi) {
  const rough = (hi - lo) / 4 || 1, power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].find((k) => k * power >= rough * 0.999) * power, out = [];
  for (let v = Math.floor(lo / step + 1e-9) * step; v < hi + step - 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}

/** Paint numbers into pixels. `b` and `f` blend towards the next hour while playing. */
export function paint(pixels, layer, a, b, f) {
  const { ramp, snow: snowRamp } = LAYERS[layer];
  const { table, min, scale } = ramp;
  const va = a.value, vb = b?.value, sa = a.snow, sb = b?.snow;
  for (let i = 0; i < pixels.length; i++) {
    let v = va[i];
    if (vb) v += (vb[i] - v) * f;
    if (v !== v) { pixels[i] = 0; continue; }
    let use = table, lo = min, k = scale;
    if (sa && (sb && f > 0.5 ? sb[i] : sa[i]) > 0.5) { use = snowRamp.table; lo = snowRamp.min; k = snowRamp.scale; }
    const n = (v - lo) * k;
    pixels[i] = use[n < 0 ? 0 : n > 1023 ? 1023 : n | 0];
  }
}
