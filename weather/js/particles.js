// Drifting lines that show which way the wind blows. They live on their own
// canvas above the map and are wiped while the map is moving.

import { mercX, mercY } from './grids.js';

const FRAME = 1000 / 30; // 30 frames a second is smooth enough and kind to batteries
const calm = matchMedia('(prefers-reduced-motion: reduce)');

export class Particles {
  constructor(map) {
    this.map = map;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'particles';
    map.getCanvasContainer().append(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.flow = null;
    map.on('movestart', () => this.stop());
    map.on('moveend', () => this.start());
    document.addEventListener('visibilitychange', () => (document.hidden ? this.stop() : this.start()));
    calm.addEventListener('change', () => this.start());
  }

  /** `shown` is what the forecast map has on screen, or null for layers without wind. */
  set(shown) {
    const had = this.flow;
    this.flow = shown?.a.u ? shown : null;
    if (!this.flow) return this.stop();
    if (!had || had.view !== this.flow.view || !this.running) this.start();
  }

  stop() {
    cancelAnimationFrame(this.running);
    this.running = 0;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  start() {
    this.stop();
    if (!this.flow || document.hidden || this.map.isMoving()) return;
    const box = this.map.getContainer(), W = box.clientWidth, H = box.clientHeight;
    const ratio = Math.min(2, devicePixelRatio || 1);
    Object.assign(this.canvas, { width: W * ratio, height: H * ratio });
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.ctx.lineWidth = 1.5;
    this.ctx.lineCap = 'round';
    const zoom = this.map.getZoom(), world = 512 * 2 ** zoom, centre = this.map.getCenter().wrap();
    this.left = mercX(centre.lng) - W / 2 / world;
    this.top = mercY(centre.lat) - H / 2 / world;
    Object.assign(this, { W, H, world, pace: 0.14 * 2 ** ((zoom - 5) * 0.3) * (this.flow.level && this.flow.level <= 500 ? 0.4 : 1) }); // the jet stream would blur past
    this.n = Math.min(4200, Math.round(W * H / 330));
    this.x = new Float32Array(this.n);
    this.y = new Float32Array(this.n);
    this.age = new Uint8Array(this.n);
    for (let i = 0; i < this.n; i++) this.drop(i);
    if (calm.matches) {
      for (let i = 0; i < 26; i++) this.step(false); // a still picture of the same streaks
      return;
    }
    let last = 0;
    const tick = (now) => {
      this.running = requestAnimationFrame(tick);
      if (now - last < FRAME - 2) return;
      last = now;
      this.step(true);
    };
    this.running = requestAnimationFrame(tick);
  }

  drop(i) {
    this.x[i] = Math.random() * this.W;
    this.y[i] = Math.random() * this.H;
    this.age[i] = 40 + Math.random() * 90;
  }

  step(fade) {
    const { ctx, flow, W, H, x, y, age, pace } = this;
    if (fade) {
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = 'rgba(0,0,0,.91)';
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
    }
    const { a, b, f, view, w, h } = flow;
    const kx = w / (view.x1 - view.x0), ky = h / (view.y1 - view.y0);
    const ox = (this.left - view.x0) * kx, oy = (this.top - view.y0) * ky, sx = kx / this.world, sy = ky / this.world;
    const slow = new Path2D(), brisk = new Path2D(), strong = new Path2D();
    for (let i = 0; i < this.n; i++) {
      if (age[i] === 0) { this.drop(i); continue; }
      age[i]--;
      const cx = (ox + x[i] * sx) | 0, cy = (oy + y[i] * sy) | 0;
      if (cx < 0 || cy < 0 || cx >= w || cy >= h) { age[i] = 0; continue; }
      const k = cy * w + cx;
      let u = a.u[k], v = a.v[k];
      if (b) { u += (b.u[k] - u) * f; v += (b.v[k] - v) * f; }
      if (u !== u) { age[i] = 0; continue; }
      const nx = x[i] + u * pace, ny = y[i] - v * pace;
      const speed = u * u + v * v, path = speed < 125 ? slow : speed < 620 ? brisk : strong; // 11 and 25 m/s: where the map turns from blue to red, and then to gold
      path.moveTo(x[i], y[i]);
      path.lineTo(nx, ny);
      x[i] = nx; y[i] = ny;
      if (nx < 0 || ny < 0 || nx > W || ny > H) age[i] = 0;
    }
    for (const [path, ink] of [[slow, 'rgba(176,214,255,.85)'], [brisk, '#fff3d6'], [strong, 'rgba(109,10,30,.85)']]) { ctx.strokeStyle = ink; ctx.stroke(path); }
  }
}
