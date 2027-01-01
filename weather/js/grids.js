// Where each weather model's numbers sit on the globe.
//
// Every grid answers one question: for a picture of W x H pixels covering a
// piece of the map, which four grid points surround each pixel, and how much
// does each count? The answer (a "lookup") depends only on the view, so it is
// built once and reused for every hour of the forecast. Its `spots` say which
// stretches of the file hold those grid points: `ranges` to read, `count` numbers,
// put in place from number `at` on.

const RAD = Math.PI / 180;

/** Web Mercator: longitude/latitude to 0..1 map coordinates and back. */
export const mercX = (lon) => (lon + 180) / 360;
export const mercY = (lat) => {
  const s = Math.sin(Math.max(-85.05, Math.min(85.05, lat)) * RAD);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
};
export const lonOf = (x) => x * 360 - 180;
export const latOf = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD;

/** A lookup with every pixel switched off (NaN weights stay NaN when sampled). */
function emptyLookup(w, h) {
  return { w, h, index: new Int32Array(w * h * 4), weight: new Float32Array(w * h * 4).fill(NaN), spots: null, count: 0 };
}

/** One block of rows and columns. */
function block(lookup, r0, r1, c0, c1) {
  lookup.count = (r1 - r0) * (c1 - c0);
  lookup.spots = [{ ranges: [{ start: r0, end: r1 }, { start: c0, end: c1 }], at: 0, count: lookup.count }];
  return lookup;
}

/** Blend the four neighbours of every pixel. Missing data comes out as NaN. */
export function sample(lookup, data, out = new Float32Array(lookup.w * lookup.h)) {
  const { index, weight } = lookup;
  for (let i = 0, k = 0; i < out.length; i++, k += 4) {
    out[i] = data[index[k]] * weight[k] + data[index[k + 1]] * weight[k + 1]
      + data[index[k + 2]] * weight[k + 2] + data[index[k + 3]] * weight[k + 3];
  }
  return out;
}

/** Same, but keeps a pixel when only some neighbours are missing (wave height next to a beach). */
export function samplePartial(lookup, data, out = new Float32Array(lookup.w * lookup.h)) {
  const { index, weight } = lookup;
  for (let i = 0, k = 0; i < out.length; i++, k += 4) {
    let sum = 0, total = 0;
    for (let j = k; j < k + 4; j++) {
      const v = data[index[j]], wt = weight[j];
      if (v === v && wt === wt) { sum += v * wt; total += wt; }
    }
    out[i] = total > 0.35 ? sum / total : NaN;
  }
  return out;
}

/** Plain latitude/longitude grid. Row 0 is the southernmost. */
export class LatLonGrid {
  constructor({ nx, ny, lat0, lon0, dLat, dLon, global = true }) {
    Object.assign(this, { nx, ny, lat0, lon0, dLat, dLon, global });
  }

  lookup(view, w, h) {
    const out = emptyLookup(w, h);
    const { nx, ny } = this;
    const cols = new Float64Array(w), rows = new Float64Array(h);
    let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
    for (let i = 0; i < w; i++) {
      let x = (lonOf(view.x0 + (view.x1 - view.x0) * (i + 0.5) / w) - this.lon0) / this.dLon;
      if (this.global) x = ((x % nx) + nx) % nx;
      cols[i] = x; xMin = Math.min(xMin, x); xMax = Math.max(xMax, x);
    }
    for (let j = 0; j < h; j++) {
      const y = (latOf(view.y0 + (view.y1 - view.y0) * (j + 0.5) / h) - this.lat0) / this.dLat;
      rows[j] = y; yMin = Math.min(yMin, y); yMax = Math.max(yMax, y);
    }
    // A view that crosses the grid's seam reads whole rows, which is rare and still small.
    const seam = this.global && (cols[w - 1] < cols[0] || xMax >= nx - 1);
    const c0 = seam ? 0 : Math.max(0, Math.floor(xMin)), c1 = seam ? nx : Math.min(nx, Math.floor(xMax) + 2);
    const r0 = Math.max(0, Math.floor(yMin)), r1 = Math.min(ny, Math.floor(yMax) + 2);
    if (c1 <= c0 || r1 <= r0) return out;
    const width = c1 - c0;
    for (let j = 0, k = 0; j < h; j++) {
      const y = rows[j], ya = Math.floor(y), fy = y - ya;
      const rowOk = ya >= 0 && ya + 1 < ny;
      for (let i = 0; i < w; i++, k += 4) {
        const x = cols[i], xa = Math.floor(x), fx = x - xa;
        const xb = this.global ? (xa + 1) % nx : xa + 1;
        if (!rowOk || xa < 0 || xb >= nx) continue;
        const a = (ya - r0) * width, b = a + width;
        out.index[k] = a + xa - c0; out.index[k + 1] = a + xb - c0;
        out.index[k + 2] = b + xa - c0; out.index[k + 3] = b + xb - c0;
        out.weight[k] = (1 - fy) * (1 - fx); out.weight[k + 1] = (1 - fy) * fx;
        out.weight[k + 2] = fy * (1 - fx); out.weight[k + 3] = fy * fx;
      }
    }
    return block(out, r0, r1, c0, c1);
  }
}

/** Lambert conformal grid: the US regional models (HRRR, National Blend). */
export class LambertGrid {
  constructor({ nx, ny, dx, lat0, lon0, parallel, centralLon, radius }) {
    Object.assign(this, { nx, ny, dx, centralLon, radius });
    this.n = Math.sin(parallel * RAD);
    this.f = Math.cos(parallel * RAD) * Math.tan(Math.PI / 4 + parallel * RAD / 2) ** this.n / this.n;
    [this.px, this.py] = this.project(lat0, lon0);
  }

  project(lat, lon) {
    const rho = this.radius * this.f / Math.tan(Math.PI / 4 + lat * RAD / 2) ** this.n;
    const theta = this.n * (lon - this.centralLon) * RAD;
    return [rho * Math.sin(theta), -rho * Math.cos(theta)];
  }

  /** Angle between "up" on this grid and true north, in radians. */
  tilt(lon) { return this.n * (lon - this.centralLon) * RAD; }

  lookup(view, w, h) {
    const out = emptyLookup(w, h);
    const { nx, ny, dx } = this;
    const gx = new Float32Array(w * h), gy = new Float32Array(w * h);
    const sin = new Float64Array(w), cos = new Float64Array(w);
    for (let i = 0; i < w; i++) {
      const lon = lonOf(view.x0 + (view.x1 - view.x0) * (i + 0.5) / w);
      const theta = this.n * (((lon - this.centralLon + 540) % 360) - 180) * RAD;
      sin[i] = Math.sin(theta); cos[i] = Math.cos(theta);
    }
    let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
    for (let j = 0, p = 0; j < h; j++) {
      const lat = latOf(view.y0 + (view.y1 - view.y0) * (j + 0.5) / h);
      const rho = this.radius * this.f / Math.tan(Math.PI / 4 + lat * RAD / 2) ** this.n;
      for (let i = 0; i < w; i++, p++) {
        const x = (rho * sin[i] - this.px) / dx, y = (-rho * cos[i] - this.py) / dx;
        gx[p] = x; gy[p] = y;
        if (x >= 0 && y >= 0 && x < nx - 1 && y < ny - 1) {
          xMin = Math.min(xMin, x); xMax = Math.max(xMax, x);
          yMin = Math.min(yMin, y); yMax = Math.max(yMax, y);
        }
      }
    }
    if (xMin === Infinity) return out; // the view is outside the model's area
    const c0 = Math.floor(xMin), c1 = Math.min(nx, Math.floor(xMax) + 2);
    const r0 = Math.floor(yMin), r1 = Math.min(ny, Math.floor(yMax) + 2);
    const width = c1 - c0;
    for (let p = 0, k = 0; p < gx.length; p++, k += 4) {
      const x = gx[p], y = gy[p];
      if (!(x >= 0 && y >= 0 && x < nx - 1 && y < ny - 1)) continue;
      const xa = Math.floor(x), ya = Math.floor(y), fx = x - xa, fy = y - ya;
      const a = (ya - r0) * width + xa - c0;
      out.index[k] = a; out.index[k + 1] = a + 1; out.index[k + 2] = a + width; out.index[k + 3] = a + width + 1;
      out.weight[k] = (1 - fy) * (1 - fx); out.weight[k + 1] = (1 - fy) * fx;
      out.weight[k + 2] = fy * (1 - fx); out.weight[k + 3] = fy * fx;
    }
    return block(out, r0, r1, c0, c1);
  }
}

/**
 * ECMWF's own 9 km grid (O1280): rings of latitude from north to south, each
 * ring starting at Greenwich and holding fewer points towards the poles. The
 * file is one long list, so a view reads a stretch of each ring it touches, or two
 * where it crosses Greenwich.
 */
export class OctahedralGrid {
  constructor(lines) {
    this.lines = lines; // rings per hemisphere
    this.dLat = 180 / (2 * lines + 0.5);
    this.count = 4 * lines * (lines + 9);
  }

  ringSize(r) { return r < this.lines ? 20 + 4 * r : 20 + 4 * (2 * this.lines - 1 - r); }

  /** Position in the file of a ring's first point. */
  ringStart(r) {
    if (r <= this.lines) return 2 * r * (r + 9);
    const left = 2 * this.lines - r;
    return this.count - 2 * left * (left + 9);
  }

  lookup(view, w, h) {
    const out = emptyLookup(w, h);
    const rings = 2 * this.lines;
    const ringOf = (lat) => this.lines - 0.5 - lat / this.dLat;
    const top = Math.max(0, Math.floor(ringOf(latOf(view.y0))));
    const bottom = Math.min(rings - 1, Math.floor(ringOf(latOf(view.y1))) + 1);
    if (bottom <= top) return out;
    const turn = new Float64Array(w); // longitude as a fraction of a full turn from Greenwich
    for (let i = 0; i < w; i++) turn[i] = (((view.x0 + (view.x1 - view.x0) * (i + 0.5) / w - 0.5) % 1) + 1) % 1;
    const around = view.x1 - view.x0 > 0.999, over = turn[w - 1] < turn[0]; // the view is as wide as the world, or crosses Greenwich
    const first = [], at = []; // per ring: the stretch's first point, and where it is put
    out.spots = [];
    for (let r = top; r <= bottom; r++) {
      const n = this.ringSize(r), from = around ? 0 : Math.floor(turn[0] * n) % n;
      const count = around ? n : Math.min(n, Math.floor(turn[w - 1] * n) + 2 + (over ? n : 0) - from); // up to the neighbour right of the last pixel
      first.push(from);
      at.push(out.count);
      for (const [start, end] of [[from, Math.min(n, from + count)], [0, from + count - n]]) {
        if (end <= start) continue;
        out.spots.push({ ranges: [{ start: 0, end: 1 }, { start: this.ringStart(r) + start, end: this.ringStart(r) + end }], at: out.count, count: end - start });
        out.count += end - start;
      }
    }
    for (let j = 0, k = 0; j < h; j++) {
      const r = ringOf(latOf(view.y0 + (view.y1 - view.y0) * (j + 0.5) / h));
      const ra = Math.floor(r), fy = r - ra;
      if (ra < 0 || ra + 1 >= rings) { k += 4 * w; continue; }
      const na = this.ringSize(ra), nb = this.ringSize(ra + 1);
      const sa = at[ra - top], sb = at[ra + 1 - top], pa = na - first[ra - top], pb = nb - first[ra + 1 - top];
      for (let i = 0; i < w; i++, k += 4) {
        const xa = turn[i] * na, xb = turn[i] * nb;
        const ia = Math.floor(xa), ib = Math.floor(xb), fa = xa - ia, fb = xb - ib;
        out.index[k] = sa + (ia + pa) % na; out.index[k + 1] = sa + (ia + 1 + pa) % na;
        out.index[k + 2] = sb + (ib + pb) % nb; out.index[k + 3] = sb + (ib + 1 + pb) % nb;
        out.weight[k] = (1 - fy) * (1 - fa); out.weight[k + 1] = (1 - fy) * fa;
        out.weight[k + 2] = fy * (1 - fb); out.weight[k + 3] = fy * fb;
      }
    }
    return out;
  }
}
