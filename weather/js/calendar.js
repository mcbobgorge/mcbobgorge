// A calendar of our own, to look back at the radar or satellite of a past day.

import { HOUR } from './clock.js';
import { el } from './panel.js';

const MONTH = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }), FULL = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const TIME = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
const STEP = 5; // minutes
const icon = (name) => { const box = el('span'); box.innerHTML = `<svg class="glyph" aria-hidden="true"><use href="#${name}"/></svg>`; return box.firstChild; };
const sameDay = (a, b) => a.toDateString() === b.toDateString();

/** Fill `dialog` with a calendar that reaches back to `first`, and call `pick(time)` with what was chosen. Times are this device's. */
export function calendar(dialog, { at, first, pick }) {
  let day = new Date(at), shown = new Date(day.getFullYear(), day.getMonth(), 1);
  const now = Date.now(), from = new Date(new Date(first).setHours(0, 0, 0, 0)), able = (d) => d >= from && d <= now;
  const title = el('b', { 'aria-live': 'polite' }), grid = el('div', { class: 'month' }), clock = el('output'), summary = el('p', { class: 'fine' });
  const slider = el('input', { type: 'range', class: 'range', min: 0, max: 24 * 60 / STEP - 1, step: 1, 'aria-label': 'Time of day' });
  slider.value = Math.round((day.getHours() * 60 + day.getMinutes()) / STEP);
  const chosen = () => { const d = new Date(day); d.setHours(0, slider.value * STEP, 0, 0); return d; };
  const turn = (months) => { shown = new Date(shown.getFullYear(), shown.getMonth() + months, 1); draw(); };
  const step = (name, label, months) => el('button', { type: 'button', class: `square ${name}`, 'aria-label': label, 'data-tip': label, onclick: () => turn(months) }, icon(Math.abs(months) > 1 ? 'i-far' : 'i-next'));
  const arrows = [step('back', 'Year before', -12), step('back', 'Month before', -1), step('', 'Next month', 1), step('', 'Next year', 12)];
  const go = el('button', { type: 'button', class: 'big', onclick: () => { dialog.close(); pick(Math.min(now, +chosen())); } }, 'Show');

  const tell = () => {
    const t = chosen();
    clock.textContent = TIME.format(t);
    slider.setAttribute('aria-valuetext', TIME.format(t));
    slider.style.setProperty('--at', `${slider.value / slider.max * 100}%`);
    go.disabled = t > now || t < first - 24 * HOUR;
    summary.textContent = t > now ? 'That time has not come yet.' : `Ends ${FULL.format(t)}, ${TIME.format(t)}`;
  };
  function draw(focus) {
    title.textContent = MONTH.format(shown);
    arrows.forEach((a, i) => { const months = [-12, -1, 1, 12][i], to = new Date(shown.getFullYear(), shown.getMonth() + months, 1); a.disabled = months > 0 ? to > now : new Date(to.getFullYear(), to.getMonth() + 1, 0) < from; });
    const lead = shown.getDay(), count = new Date(shown.getFullYear(), shown.getMonth() + 1, 0).getDate(), inView = day.getMonth() === shown.getMonth() && day.getFullYear() === shown.getFullYear();
    grid.replaceChildren(...['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => el('i', { 'aria-hidden': true }, d)), ...Array.from({ length: count }, (_, i) => {
      const d = new Date(shown.getFullYear(), shown.getMonth(), i + 1), on = sameDay(d, day);
      const b = el('button', { type: 'button', 'aria-pressed': on, 'aria-label': FULL.format(d), disabled: !able(d), tabIndex: on || (!inView && i === 0) ? 0 : -1, onclick: () => { day = d; draw(true); tell(); } }, String(i + 1));
      if (i === 0) b.style.gridColumn = lead + 1;
      return b;
    }));
    if (focus) grid.querySelector('[aria-pressed=true]')?.focus();
  }
  grid.onkeydown = (e) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key], months = { PageUp: -1, PageDown: 1 }[e.key];
    if (!by && !months) return;
    e.preventDefault();
    const d = months ? new Date(day.getFullYear(), day.getMonth() + months, Math.min(day.getDate(), 28)) : new Date(day.getFullYear(), day.getMonth(), day.getDate() + by);
    if (!able(d)) return;
    day = d; shown = new Date(d.getFullYear(), d.getMonth(), 1);
    draw(true); tell();
  };
  slider.oninput = tell;
  dialog.querySelector('.fill').replaceChildren(
    el('div', { class: 'turn' }, arrows[0], arrows[1], title, arrows[2], arrows[3]), grid,
    el('div', { class: 'hour' }, clock, slider), el('div', { class: 'last' }, summary, go));
  draw(); tell();
  dialog.showModal();
  grid.querySelector('[aria-pressed=true]')?.focus();
}
