// The time strip: one sideways scroller that is both the map's timeline and a
// place's forecast table. Whatever sits at the needle is the hour on the map.

import { HOUR } from './clock.js';
import { panorama, sun } from './sky.js';

export const GUTTER = 70; // px, the column of row names; the needle stands just right of it
const still = matchMedia('(prefers-reduced-motion: reduce)');

export class Strip {
  /**
   * `onTime(t, settled)` runs as the reader moves through time, `onGrab` when
   * they take hold of the strip, `onHover(t | null)` as a mouse passes over it.
   */
  constructor(root, { onTime, onGrab, onHover }) {
    Object.assign(this, { root, onTime, onGrab, onHover, scroller: root.querySelector('.scroller'), needle: root.querySelector('.needle') });
    const { scroller } = this;
    scroller.addEventListener('scroll', () => this.scrolled(), { passive: true });
    scroller.addEventListener('touchstart', () => { this.held = true; this.onGrab(); }, { passive: true });
    for (const type of ['touchend', 'touchcancel']) scroller.addEventListener(type, () => { this.held = false; this.rest(); }, { passive: true });
    scroller.addEventListener('wheel', (e) => {
      this.onGrab();
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || e.ctrlKey) return;
      e.preventDefault(); // a plain mouse wheel only turns up and down
      scroller.scrollLeft += e.deltaY;
    }, { passive: false });
    scroller.addEventListener('pointerdown', (e) => this.drag(e));
    scroller.addEventListener('click', (e) => {
      if (this.dragged) { this.dragged = false; return; }
      const t = this.timeAt(e.clientX);
      if (t !== null) this.go(t);
    });
    scroller.addEventListener('pointermove', (e) => e.pointerType === 'mouse' && !e.buttons && this.onHover(this.timeAt(e.clientX, true)));
    scroller.addEventListener('pointerleave', () => this.onHover(null));
    scroller.addEventListener('keydown', (e) => {
      const by = { ArrowLeft: -1, ArrowRight: 1, PageUp: -24, PageDown: 24 }[e.key];
      const to = by ? this.time + by * HOUR : e.key === 'Home' ? this.start : e.key === 'End' ? this.end : null;
      if (to === null) return;
      e.preventDefault();
      this.onGrab();
      this.seek(to);
      this.onTime(this.time, true);
    });
  }

  /**
   * `px` is the width of an hour, `group` how many hours share a label, `rows`
   * the table under them: { name, cls, cell(i) } per hour (or per group) or
   * { name, cls, chart } for something drawn across the whole strip. `at` is
   * the spot whose sky lies behind the hours.
   */
  render({ start, end, px, group, clock, rows = [], dayNote, at }) {
    const keep = this.time ?? start;
    const n = Math.max(1, Math.round((end - start) / HOUR) + 1);
    const hours = Array.from({ length: n }, (_, i) => clock.parts(start + i * HOUR));
    const runs = (starts) => {
      const at = hours.map((_, i) => i).filter((i) => i === 0 || starts(i));
      return at.map((i, k) => [i, (at[k + 1] ?? n) - i]);
    };
    const days = runs((i) => hours[i].key !== hours[i - 1].key);
    const groups = runs((i) => hours[i].h % group === 0 && hours[i].h !== hours[i - 1].h);
    const midnight = (i) => (i && hours[i].h === 0 ? ' midnight' : '');
    const plain = rows.length === 0;
    const hourName = (t) => (clock.whole ? clock.hour(t).replace(' ', '\u2009') : clock.hour(t).replace(/\s([AP])M/, (_, half) => half.toLowerCase())); // 3 PM, or a narrower 3:30p

    const html = [`<table style="width:${GUTTER + n * px}px"><colgroup><col style="width:${GUTTER}px"><col span="${n}" style="width:${px}px"></colgroup><thead><tr class="days"><td class="gutter"></td>`];
    for (const [i, len] of days) {
      const t = start + i * HOUR, room = len * px;
      html.push(`<th colspan="${len}" class="${midnight(i)}">${room > 34 ? `<span>${room > 86 ? clock.date(t) : clock.day(t)}${room > 230 && dayNote ? `<i>${dayNote(t)}</i>` : ''}</span>` : ''}</th>`);
    }
    html.push('</tr><tr class="hours"><td class="gutter"></td>');
    for (const [i, len] of groups) html.push(`<th colspan="${len}" scope="col" class="${midnight(i)}">${len * px > 30 ? hourName(start + i * HOUR) : ''}</th>`);
    html.push('</tr></thead><tbody>');
    for (const row of rows) {
      html.push(`<tr class="${row.cls}"><th scope="row" class="gutter">${row.name}</th>`);
      if (row.chart) html.push(`<td colspan="${n}" class="chart">${row.chart}</td>`);
      else for (const [i, len] of group === 1 ? hours.map((_, k) => [k, 1]) : groups) html.push(row.cell(i, midnight(i), len));
      html.push('</tr>');
    }
    html.push('</tbody></table>');
    Object.assign(this, { start, end: start + (n - 1) * HOUR, px, clock });
    this.scroller.innerHTML = `<div class="track" style="width:calc(100% + ${(n - 1) * px}px)">${html.join('')}</div>`;
    const middle = plain || rows[0].chart ? 0 : px / 2, x = (t) => GUTTER + middle + (t - start) / HOUR * px; // a column stands for the hour in its middle
    this.scene = { start, end: this.end, x, px, scenic: plain };
    this.paintSky(at);
    this.root.classList.toggle('plain', plain);
    this.root.classList.toggle('tower', plain || rows[0].cls === 'sky'); // there is room for one beside the sky
    this.root.classList.toggle('lines', group > 1);
    this.root.style.setProperty('--px', `${px}px`);
    this.labels = group > 1 && !plain ? [...this.scroller.querySelectorAll('.hours th')].map((th, k) => [groups[k][0] * px, th]) : [];
    this.notes = [...this.scroller.querySelectorAll('.days i')].map((note) => { const [i, len] = days[note.closest('th').cellIndex - 1]; return [(i + len) * px, note]; });
    this.seek(keep);
  }

  /** Put the sky of this spot behind the hours. Another table over the same hours keeps the one that is there. */
  paintSky(at) {
    const { start, end, x, px, scenic } = this.scene, sky = [start, end, x(start), px, scenic, at.lat, at.lon].join();
    const same = this.sky?.dataset.of === sky;
    if (!same) { this.sky?.remove(); this.sky = panorama({ ...this.scene, ...at }); this.sky.dataset.of = sky; }
    this.spot = at;
    this.scroller.firstChild.prepend(this.sky);
    if (!same) this.sky.paint();
  }

  /** The map has moved: show when it is day there, if that changed enough to see. */
  shine(at) {
    if (!this.scene) return;
    const was = sun(this.start, this.spot.lat, this.spot.lon), is = sun(this.start, at.lat, at.lon);
    if (Math.max(Math.abs(was.up - is.up), Math.abs(was.down - is.down)) > 0.3 * HOUR) this.paintSky(at);
  }

  /** The hour at the needle. */
  get time() {
    if (this.px === undefined) return null;
    return Math.min(this.end, Math.max(this.start, this.start + (this.at ?? this.scroller.scrollLeft) / this.px * HOUR));
  }

  /** Jump to a time without telling anyone. */
  seek(t) {
    this.at = Math.max(0, Math.min((this.end - this.start) / HOUR, (t - this.start) / HOUR)) * this.px;
    this.scroller.scrollLeft = this.at;
    this.set = this.scroller.scrollLeft;
    this.trim();
  }

  /** Drop the hour label that is sliding under the row names, where "12 PM" would read "2 PM", and a day's note when there is no room left for it. */
  trim() {
    const left = this.scroller.scrollLeft;
    for (const [x, th] of this.labels) th.classList.toggle('past', x < left - 1);
    for (const [x, note] of this.notes) note.classList.toggle('past', x - left < 262);
  }

  /** Glide to a time as if the reader had scrolled there. */
  go(t) {
    this.onGrab();
    const left = Math.round((t - this.start) / HOUR) * this.px;
    const far = Math.abs(left - this.scroller.scrollLeft) > 1200;
    this.at = null;
    if (far || still.matches) { this.seek(t); this.onTime(this.time, true); } else this.scroller.scrollTo({ left, behavior: 'smooth' });
  }

  timeAt(clientX, loose) {
    const x = clientX - this.scroller.getBoundingClientRect().left;
    if (x < GUTTER && !loose) return null;
    const i = Math.floor((x - GUTTER + this.scroller.scrollLeft) / this.px);
    return Math.max(this.start, Math.min(this.end, this.start + i * HOUR));
  }

  scrolled() {
    this.trim();
    if (this.at !== null && Math.abs(this.scroller.scrollLeft - this.set) < 1.5) return; // our own doing
    this.at = null;
    this.onTime(this.time, false);
    this.rest();
  }

  /** Once the strip stops moving, line the needle up with a whole hour. */
  rest() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.held || this.at !== null) return;
      const left = this.scroller.scrollLeft, snapped = Math.round(left / this.px) * this.px;
      if (Math.abs(left - snapped) > 1.5 && !still.matches) return this.scroller.scrollTo({ left: snapped, behavior: 'smooth' });
      this.seek(this.start + snapped / this.px * HOUR);
      this.onTime(this.time, true);
    }, 140);
  }

  drag(e) {
    if (e.pointerType !== 'mouse' || e.button) return;
    const x = e.clientX, left = this.scroller.scrollLeft;
    this.dragged = false;
    const move = (m) => {
      if (Math.abs(m.clientX - x) > 3 && !this.dragged) { this.dragged = this.held = true; this.onGrab(); }
      if (this.dragged) this.scroller.scrollLeft = left - (m.clientX - x);
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      this.held = false;
      if (this.dragged) this.rest();
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    e.preventDefault(); // no text selection while dragging
    this.scroller.focus({ preventScroll: true });
  }
}
