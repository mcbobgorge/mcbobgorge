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

// A night sea when nothing is happening, then hotter and brighter as it matters more: cobalt, violet, pink, orange, gold, cream.
const wind = new Ramp([
  [0, '#0a1147'], [5 * MPH, '#122c94'], [10 * MPH, '#1f55dc'], [15 * MPH, '#5a5cf0'], [20 * MPH, '#9a45dc'],
  [25 * MPH, '#d8349c'], [30 * MPH, '#f7455f'], [40 * MPH, '#ff7a24'], [50 * MPH, '#ffb52b'], [60 * MPH, '#ffe15c'],
  [75 * MPH, '#fff6d6'], [100 * MPH, '#9df2dc'], [130 * MPH, '#26c9c2'], [165 * MPH, '#0d8f8a'], [200 * MPH, '#0b5a4a'],
]);
// Blues below freezing, greens above it: the freezing line is the edge you can see.
const temp = new Ramp([
  [fromF(-30), '#1a0b45'], [fromF(-10), '#3f1f96'], [fromF(10), '#2c46d8'], [fromF(22), '#3f8df0'], [fromF(31.9), '#b4e4ff'],
  [fromF(32.1), '#157f6b'], [fromF(42), '#3fa548'], [fromF(52), '#a9cc3b'], [fromF(62), '#ffdb3d'], [fromF(74), '#ff9c22'],
  [fromF(85), '#fb5a26'], [fromF(95), '#dc1f3c'], [fromF(105), '#a30f5e'], [fromF(120), '#4d0846'],
]);
const rain = new Ramp([
  [0, '#137c8c00'], [0.08, '#137c8c00'], [0.25, '#15899ad0'], [1, '#22c6c4f0'], [2.5, '#8fe06cfa'], [5, '#ffe14a'],
  [10, '#ff9226'], [20, '#ec2f15'], [40, '#a30f5e'],
]);
const snow = new Ramp([
  [0, '#7a4ad000'], [0.08, '#7a4ad000'], [0.25, '#7a4ad0d0'], [1, '#b56be8f0'], [2.5, '#ec86dcfa'], [5, '#ffb9e0'],
  [10, '#ffe6ee'], [20, '#ffffff'],
]);
const cloud = new Ramp([[0, '#2a49c800'], [12, '#2a49c830'], [40, '#5672e6b0'], [70, '#b3bcf4e8'], [88, '#f3dca6f5'], [100, '#fff7e2']]);
const waves = new Ramp([
  [0, '#0a1459'], [2 * FT, '#1337ac'], [4 * FT, '#1f66e4'], [6 * FT, '#1f9fe6'], [10 * FT, '#2fdcc4'], [15 * FT, '#ffe056'],
  [20 * FT, '#ff8a2a'], [30 * FT, '#f5366f'],
]);
const smoke = new Ramp([
  [0, '#5b305000'], [4, '#5b305000'], [12, '#5b3050b0'], [35, '#9a3f3ce6'], [55, '#d0562c'], [125, '#ff9429'], [250, '#ffd557'], [500, '#fff6d6'],
]);
export const radar = new Ramp([
  [0, '#137c8c00'], [9, '#137c8c00'], [12, '#137c8cd0'], [20, '#22bfbff0'], [28, '#58d68a'], [36, '#b9e24a'], [40, '#ffe14a'],
  [45, '#ff9f28'], [50, '#fa5a22'], [55, '#dc1f2c'], [62, '#e0389c'], [75, '#fff0fa'],
]);

/** Heights the wind map can show, by the air pressure (hPa) found there. */
export const LEVELS = { 0: 'the ground', 850: [5000, 1500], 700: [10000, 3000], 600: [14000, 4200], 500: [18000, 5500], 300: [30000, 9000] };

const speed = (u) => UNITS.wind[u.wind], heat = (u) => UNITS.temp[u.temp], size = (u) => UNITS.size[u.size];

/**
 * What each map layer is called, how it is coloured, and how its numbers read:
 * `of` converts to the reader's unit, `say` puts a value into words, `flip`
 * names the setting that the legend's unit button changes. `lean` says how far a brush stroke
 * may stray from the true value: by a share of it, and by an amount.
 */
export const LAYERS = {
  wind: { name: 'Wind', ramp: wind, lean: [0.1, 2.2 * MPH], range: [0, 60 * MPH], aloft: [0, 160 * MPH], flip: 'wind', unit: (u) => speed(u).label, of: (v, u) => speed(u).of(v), say: (v, u) => `${Math.round(speed(u).of(v))} ${speed(u).label}` },
  gust: { name: 'Gusts', ramp: wind, lean: [0.1, 2.2 * MPH], range: [0, 60 * MPH], flip: 'wind', unit: (u) => speed(u).label, of: (v, u) => speed(u).of(v), say: (v, u) => `Gusts ${Math.round(speed(u).of(v))} ${speed(u).label}` },
  rain: {
    name: 'Rain and snow', ramp: rain, snow, lean: [0.35, 0], range: [0, 10.16], flip: 'size', unit: (u) => `${size(u).rain} per hour`, of: (v, u) => size(u).rainOf(v),
    say: (v, u) => (v < 0.08 ? 'Dry' : `${size(u).rainOf(v).toFixed(size(u).rain === 'in' ? 2 : 1)} ${size(u).rain}/h`),
  },
  temp: { name: 'Temperature', ramp: temp, lean: [0, 2.4], range: [fromF(-10), fromF(110)], flip: 'temp', unit: (u) => heat(u).label, of: (v, u) => heat(u).of(v), say: (v, u) => `${Math.round(heat(u).of(v))}°` },
  cloud: { name: 'Clouds', ramp: cloud, lean: [0.3, 0], range: [0, 100], unit: () => '% of sky', of: (v) => v, say: (v) => `${Math.round(v)}% cloud` },
  radar: { name: 'Radar', observed: true, ramp: radar, lean: [0.1, 1.5], range: [10, 62], words: [['Light', 18], ['Moderate', 37], ['Heavy', 52]] },
  satellite: { name: 'Satellite', observed: true },
  waves: { name: 'Waves', ramp: waves, lean: [0.1, 0.9 * FT], range: [0, 20 * FT], flip: 'size', unit: (u) => size(u).height, of: (v, u) => size(u).heightOf(v), say: (v, u) => `Waves ${size(u).heightOf(v).toFixed(1)} ${size(u).height}` },
  smoke: { name: 'Smoke', ramp: smoke, lean: [0.35, 0], range: [0, 250], unit: () => 'µg/m³ near the ground', of: (v) => v, say: (v) => `${Math.round(v)} µg/m³` },
};

/** Round numbers from at or below `lo` to at or above `hi`, in about four steps. */
export function ticks(lo, hi) {
  const rough = (hi - lo) / 4 || 1, power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].find((k) => k * power >= rough * 0.999) * power, out = [];
  for (let v = Math.floor(lo / step + 1e-9) * step; v < hi + step - 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}
