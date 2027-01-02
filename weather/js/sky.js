// The sky behind the hours: day and night as they come at that place, painted in strokes, with the sun at
// noon and the moon as it looks that night. First comes a plain version in CSS; the painting follows when
// nobody is waiting for anything.

import { dice } from './brush.js';
import { HOUR } from './clock.js';

const DAY = 24 * HOUR, RAD = Math.PI / 180, J2000 = 946728e6, NEW_MOON = 947182440e3;

/** Noon, sunrise and sunset of the solar day whose noon is nearest to `t`. */
export function sun(t, lat, lon) {
  const d = Math.round((t - J2000) / DAY + lon / 360) - lon / 360;
  const m = (357.5291 + 0.98560028 * d) * RAD, l = m + (1.9148 * Math.sin(m) + 0.02 * Math.sin(2 * m) + 282.9372) * RAD;
  const noon = J2000 + (d + 0.0053 * Math.sin(m) - 0.0069 * Math.sin(2 * l)) * DAY, tilt = Math.asin(Math.sin(l) * Math.sin(23.44 * RAD));
  const c = (Math.sin(-0.833 * RAD) - Math.sin(lat * RAD) * Math.sin(tilt)) / (Math.cos(lat * RAD) * Math.cos(tilt));
  const half = c <= -1 ? 12 : c >= 1 ? 0 : Math.acos(c) / RAD / 15; // hours; near the poles the sun stays up or down all day
  return { noon, up: noon - half * HOUR, down: noon + half * HOUR };
}

/** How far the moon is through its month: 0 is new, 0.5 is full. */
const moonAge = (t) => ((t - NEW_MOON) / DAY / 29.530589 % 1 + 1) % 1;

/** The lit part of the moon, in a circle of radius `r`. */
function moonShape(age, r, south) {
  const waxing = age < 0.5, c = Math.cos(2 * Math.PI * age) * (waxing ? 1 : -1), rx = Math.abs(c * r).toFixed(1);
  return `<path d="M0 ${-r}A${r} ${r} 0 0 ${waxing ? 1 : 0} 0 ${r}A${rx} ${r} 0 0 ${c > 0 ? 0 : 1} 0 ${-r}z"${south ? ' transform="scale(-1)"' : ''}/>`;
}

// ---------------------------------------------------------------- colours

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const blend = (a, b, f) => a.map((x, i) => x + (b[i] - x) * f);
const css = (c) => `rgb(${c.map(Math.round)})`;
/** Hours after sunrise, or before sunset; the colour high up; the colour above the ground. */
const scale = (list) => list.map(([h, high, low]) => [h, rgb(high), rgb(low)]);
const MORNING = scale([[-2.4, '#080b38', '#1a1a66'], [-1.3, '#17155a', '#54309e'], [-0.5, '#3d2c9c', '#e0487c'], [0, '#6a58cc', '#ff8f2e'], [0.9, '#3d78e6', '#ffc65e'], [2.4, '#1f5fe0', '#8fd0ff'], [4.5, '#1a55dc', '#63b6f8']]);
const EVENING = scale([[-2.4, '#080b38', '#1a1a66'], [-1.3, '#1c1458', '#6a2a98'], [-0.5, '#4a2496', '#f0366a'], [0, '#7c4cc0', '#ff6f2a'], [0.9, '#4a74e0', '#ffb454'], [2.4, '#1f5fe0', '#8fd0ff'], [4.5, '#1a55dc', '#63b6f8']]);

/** The sky `h` hours after midnight, when the sun rises at `up` and sets at `down`. */
function light(h, up, down) {
  const morning = h < (up + down) / 2, list = morning ? MORNING : EVENING, k = morning ? h - up : down - h;
  const i = list.findIndex(([x]) => x > k);
  if (i === 0) return list[0];
  if (i < 0) return list[list.length - 1];
  const a = list[i - 1], b = list[i], f = (k - a[0]) / (b[0] - a[0]);
  return [k, blend(a[1], b[1], f), blend(a[2], b[2], f)];
}

/** One day of sky as a CSS gradient. `up` and `down` are in hours after midnight. */
export function plainSky(up, down) {
  const marks = [0, ...[-2.4, -1.3, -0.5, 0, 0.9, 2.4].map((x) => up + x), (up + down) / 2, ...[2.4, 0.9, 0, -0.5, -1.3, -2.4].map((x) => down - x), 24].filter((h) => h >= 0 && h <= 24).sort((a, b) => a - b);
  return `linear-gradient(90deg,${marks.map((h) => { const [, high, low] = light(h, up, down); return `${css(blend(high, low, 0.45))} ${(h / 24 * 100).toFixed(1)}%`; }).join()})`;
}

// ---------------------------------------------------------------- painting

const ACCENTS = ['#ff4d8d', '#ffdf5e', '#46d6f0', '#fff3d6'].map(rgb);
const GROUND = 20; // px, the height of the dark band that the hours are written on

/** Paint one day, a little at a time. `scenic` adds the sun on its way across. */
function* strokes(ctx, { W, H, up, down, scenic }) {
  const roll = dice(31), noon = (up + down) / 2 * W / 24, floor = scenic ? H - GROUND : H, peak = scenic ? 17 : 1e4, px = W / 24;
  for (let x = 0; x < W; x += 4) { // no gaps between strokes
    const [, high, low] = light((x + 2) / px, up, down), paint = ctx.createLinearGradient(0, 0, 0, floor);
    paint.addColorStop(0, css(high)); paint.addColorStop(1, css(low));
    ctx.fillStyle = paint; ctx.fillRect(x, 0, 4, H);
  }
  ctx.lineCap = 'round';
  let n = 0;
  for (let y = -1; y < floor + 2; y += 3) {
    for (let x = -4; x < W + 4; x += 6.2) {
      const cx = x + roll() * 6, cy = y + roll() * 3, [k, high, low] = light(Math.min(23.99, Math.max(0, cx / px)), up, down);
      const dx = cx - noon, dy = cy - peak, far = Math.hypot(dx, dy), ring = scenic ? Math.max(0, 1 - far / 74) : 0;
      const tone = roll() - 0.5, odd = roll();
      let c = blend(high, low, Math.min(1, Math.max(0, cy / floor + tone * 0.34)));
      if (ring > 0.1) c = blend(c, ACCENTS[1], ring * 0.55 * (0.5 + 0.5 * Math.sin(far * 0.7)));
      if (odd < 0.07 && k > -1) c = blend(c, ACCENTS[Math.floor(odd / 0.07 * 4)], 0.42);
      c = c.map((v) => Math.min(255, v * (1 + tone * 0.34)));
      const along = ring > 0.05 && far > 12 ? Math.atan2(dx, -dy) : 0.22 * Math.sin(cx * 0.035 + cy * 0.09) - 0.08, long = 2.6 + roll() * 2.2;
      ctx.strokeStyle = css(c); ctx.lineWidth = 2 + roll() * 0.7;
      ctx.beginPath(); ctx.moveTo(cx - Math.cos(along) * long, cy - Math.sin(along) * long); ctx.lineTo(cx + Math.cos(along) * long, cy + Math.sin(along) * long); ctx.stroke();
      if (++n % 40 === 0) yield;
    }
  }
  const inks = ['#fff3d6', '#fff3d6', '#ffc233', '#ff8fb4', '#aab2f2'];
  for (let i = scenic ? W * floor / 150 : 0; i > 0; i--) { // stars, but not behind the numbers of a table
    const x = roll() * W, y = roll() * (floor - 4), [k] = light(x / px, up, down), size = 0.45 + roll() * roll() * 1.1;
    if (k > -1.1 - roll() * 1.4) continue;
    ctx.fillStyle = inks[Math.floor(roll() * inks.length)]; ctx.beginPath(); ctx.arc(x, y, size, 0, 7); ctx.fill();
  }
  if (!scenic || down - up < 1) return;
  const disc = (x, y, ...rings) => { for (const [r, ink] of rings) { ctx.fillStyle = ink; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); } };
  ctx.fillStyle = 'rgba(255,243,214,.75)';
  for (let f = -0.94; f <= 0.95; f += 0.12) if (Math.abs(f) > 0.1) { ctx.beginPath(); ctx.arc(noon + f * (down - up) / 2 * px, floor - (floor - peak) * (1 - f * f), 0.9, 0, 7); ctx.fill(); }
  if (down - up < 23.5) disc(up * px, floor, [10, '#ffdf5e'], [8, '#ff8a1f'], [5, '#ffdf5e'], [2.6, '#fff3d6']);
  if (down - up < 23.5) disc(down * px, floor, [10, '#ffb454'], [8, '#f4451f'], [5, '#ff4d8d'], [2.6, '#ffdf5e']);
  disc(noon, peak, [11.5, '#ff8a1f'], [10, '#ffdf5e'], [7.4, '#ff8a1f'], [6, '#ffdf5e'], [3.6, '#f4451f'], [2.2, '#fff3d6']);
}

const painted = new Map(), calm = (fn) => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 1200 }) : setTimeout(fn, 30));
/** Paintings wait for this: call it when the first map is on screen. */
export let startPainting;
let queue = new Promise((go) => { startPainting = go; setTimeout(go, 3000); });

/** A painted day as a picture for CSS, or null if this browser cannot make one. Each kind of day is painted once. */
function painting(day) {
  const ratio = Math.min(2, Math.ceil(devicePixelRatio || 1)), key = [day.px, day.H, day.up.toFixed(1), day.down.toFixed(1), ratio].join();
  if (!painted.has(key)) {
    if (painted.size > 11) { const [oldest] = painted; painted.delete(oldest[0]); oldest[1].then((url) => url && URL.revokeObjectURL(url)); }
    const work = async () => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 24 * day.px * ratio, height: day.H * ratio }), ctx = canvas.getContext('2d');
      ctx.scale(ratio, ratio);
      const brush = strokes(ctx, { ...day, W: 24 * day.px });
      for (let done = false; !done;) done = await new Promise((resolve) => calm(() => { const t = performance.now(); let step; do step = brush.next(); while (!step.done && performance.now() - t < 3); resolve(step.done); }));
      const blob = await new Promise((resolve) => canvas.toBlob(resolve));
      return blob && URL.createObjectURL(blob);
    };
    const url = queue.then(work).catch(() => null);
    queue = url;
    painted.set(key, url);
  }
  return painted.get(key);
}

// ---------------------------------------------------------------- the whole strip of days

/**
 * The sky from `start` to `end`, the last hour that the forecast reaches, as an element that lies behind the
 * hours. `x(t)` is where a time lies on it and `px` the width of an hour. Each piece of it is a day by the sun,
 * from midnight to midnight, whatever the clocks say.
 */
export function panorama({ start, end, x, px, lat, lon, scenic }) {
  const sky = document.createElement('div'), H = scenic ? 72 : 66, days = [], html = [];
  let half = -1; // hours from sunrise to noon
  for (let s = sun(start, lat, lon); s.noon - DAY / 2 < end + HOUR; s = sun(s.noon + DAY, lat, lon)) {
    const now = (s.noon - s.up) / HOUR, age = moonAge(s.down + 4 * HOUR);
    if (half < 0 || Math.abs(now - half) > 0.25) half = now; // neighbouring days look the same
    const day = { up: 12 - half, down: 12 + half }, last = Math.max(s.down + 1.6 * HOUR, s.up + DAY - 1.6 * HOUR);
    const at = Math.min(last, Math.max(s.down + 1.6 * HOUR, s.noon + age * DAY)); // the moon, when it stands highest in the dark
    days.push(day);
    html.push(`<i style="left:${x(s.noon - DAY / 2).toFixed(1)}px;width:${24 * px + 0.5}px;background-image:${plainSky(day.up, day.down)}"></i>`);
    if (scenic && now < 11 && age > 0.03 && age < 0.97 && at < end) html.push(`<svg class="luna" viewBox="-10 -10 20 20" style="left:${(x(at) - 10).toFixed(0)}px"><circle r="8.6"/>${moonShape(age, 8, lat < 0)}</svg>`);
  }
  sky.className = scenic ? 'panorama scenic' : 'panorama';
  sky.innerHTML = `${html.join('')}${scenic ? '<b></b>' : ''}<u style="left:${(x(end) + px).toFixed(1)}px"></u>`;
  sky.paint = () => sky.querySelectorAll('i').forEach(async (day, i) => {
    const url = await painting({ ...days[i], px, H, scenic });
    if (url && sky.isConnected) day.style.backgroundImage = `url(${url})`;
  });
  return sky;
}
