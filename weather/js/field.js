// The forecast map. Given a layer, a model, a view and a time, it loads the
// hours on either side, paints a blend of the two, and stays a few hours ahead
// while playing.

import { MODELS, cellAt, latSpanOf, readLayer, timeline } from './data.js';
import { paint } from './scales.js';

const AT_ONCE = 3;
const MEMORY = matchMedia('(max-width: 800px)').matches ? 48e6 : 160e6; // bytes of loaded hours to keep

export class Field {
  /** `onPaint` runs after each repaint, `onStatus` when loading starts, stops or fails. */
  constructor(overlay, { onPaint, onStatus }) {
    Object.assign(this, { overlay, onPaint, onStatus });
    this.frames = new Map(); // key -> { picture, bytes }, least recently used first
    this.loading = new Map(); // key -> AbortController
    this.failed = new Map(); // key -> times tried
    this.want = null;
    this.shown = null;
  }

  /** Show `q`: { layer, level, model, view, w, h, t, playing, quick }. Safe to call on every scroll event. */
  async show(q) {
    const domain = MODELS[q.model].domain(q.layer, { span: latSpanOf(q.view), playing: q.playing, level: q.level });
    const want = this.want = { ...q, domain };
    if (!domain) return this.stop();
    if (this.line?.domain !== domain || Date.now() - this.line.at > 60e3) {
      let line;
      try {
        line = await timeline(domain);
      } catch (error) {
        if (this.want === want) this.onStatus({ error });
        return;
      }
      if (this.want !== want) return; // something newer was asked for meanwhile
      this.line = { domain, at: Date.now(), ...line };
    }
    this.refresh();
  }

  stop() {
    this.want = this.shown = null;
    for (const c of this.loading.values()) c.abort();
    this.loading.clear();
  }

  /** The two loaded hours around a time, and how far it is from one to the other. */
  bracket(t) {
    const { steps } = this.line;
    let lo = 0, hi = steps.length - 1;
    if (t <= steps[lo].t) return [lo, lo, 0];
    if (t >= steps[hi].t) return [hi, hi, 0];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (steps[mid].t <= t) lo = mid; else hi = mid;
    }
    const f = (t - steps[lo].t) / (steps[hi].t - steps[lo].t);
    return f < 0.02 ? [lo, lo, 0] : f > 0.98 ? [hi, hi, 0] : [lo, hi, f];
  }

  key(i) {
    const { layer, level, view, w, h } = this.want;
    return `${this.line.steps[i].url}|${layer}${level || ''}|${view.key}|${w}x${h}`;
  }

  refresh() {
    const { want } = this;
    if (!want || this.line?.domain !== want.domain) return;
    const [a, b, f] = this.bracket(want.t);
    if (want.quick) return this.paint(a, b, f); // the reader is still scrolling: show only what is loaded
    const queue = [a, b];
    if (want.playing) for (let i = b + 1; i <= b + 5 && i < this.line.steps.length; i++) queue.push(i);
    const keys = new Set(queue.map((i) => this.key(i)));
    for (const [key, c] of this.loading) if (!keys.has(key)) { c.abort(); this.loading.delete(key); }
    for (const i of queue) {
      if (this.loading.size >= AT_ONCE) break;
      this.load(i);
    }
    this.paint(a, b, f);
    const missing = [a, b].filter((i) => !this.frames.has(this.key(i)));
    this.onStatus({
      run: this.line.run, end: this.line.steps.at(-1).t, waiting: missing.length > 0,
      error: missing.some((i) => this.failed.get(this.key(i)) > 2) ? new Error('This hour did not load.') : null,
    });
  }

  async load(i) {
    const key = this.key(i);
    if (this.frames.has(key) || this.loading.has(key) || this.failed.get(key) > 2) return;
    const control = new AbortController();
    this.loading.set(key, control);
    const { want, line } = this;
    try {
      const picture = await readLayer({ ...want, step: line.steps[i], signal: control.signal });
      if (control.signal.aborted) return;
      this.frames.set(key, { picture, bytes: 4 * want.w * want.h * Object.keys(picture).length });
      this.failed.delete(key);
      this.trim();
    } catch (error) {
      if (control.signal.aborted) return;
      this.failed.set(key, (this.failed.get(key) ?? 0) + 1);
      console.warn('Map hour failed to load:', error);
      await new Promise((r) => setTimeout(r, 1200));
    } finally {
      if (this.loading.get(key) === control) this.loading.delete(key);
    }
    this.refresh();
  }

  retry() { this.failed.clear(); this.refresh(); }

  trim() {
    let total = 0;
    for (const { bytes } of this.frames.values()) total += bytes;
    for (const [key, { bytes }] of this.frames) {
      if (total <= MEMORY) break;
      this.frames.delete(key);
      total -= bytes;
    }
  }

  get(i) {
    const key = this.key(i), hit = this.frames.get(key);
    if (hit) { this.frames.delete(key); this.frames.set(key, hit); } // most recently used goes last
    return hit?.picture;
  }

  /** True when the hours needed for time `t` are loaded, so playing can move on to it. */
  ready(t) {
    if (!this.want || this.line?.domain !== this.want.domain) return false;
    const [a, b] = this.bracket(t);
    return this.frames.has(this.key(a)) && this.frames.has(this.key(b));
  }

  paint(ia, ib, f) {
    let a = this.get(ia), b = ib === ia ? null : this.get(ib);
    if (!a && !b) return; // keep the last picture until something better arrives
    if (!a) { a = b; b = null; } else if (!b) f = 0;
    const { layer, level, view, w, h } = this.want, last = this.shown;
    if (last && last.a === a && last.b === b && last.f === f && last.view === view) return;
    this.shown = { layer, level, view, w, h, a, b, f };
    this.overlay.draw(view, w, h, (ctx) => {
      if (this.image?.width !== w || this.image?.height !== h) this.image = ctx.createImageData(w, h);
      paint(new Uint32Array(this.image.data.buffer), layer, a, b, f);
      ctx.putImageData(this.image, 0, 0);
    });
    this.onPaint(this.shown);
  }

  /** What the picture on screen says at one spot: { value, dir }, or null where it has no data. */
  read(lat, lon) {
    if (!this.shown) return null;
    const { a, b, f, view, w, h } = this.shown;
    const k = cellAt(view, w, h, lat, lon);
    if (k < 0) return null;
    const mix = (name) => a[name][k] + (b ? (b[name][k] - a[name][k]) * f : 0);
    const value = mix('value');
    if (value !== value) return null;
    return { value, dir: a.u ? (Math.atan2(-mix('u'), -mix('v')) * 180 / Math.PI + 360) % 360 : null };
  }
}
