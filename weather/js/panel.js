// The place panel: what one spot can expect, in four ways. Everything that runs
// along the clock is drawn inside the time strip, so it scrolls with the map.

import { HOUR, fromNow } from './clock.js';
import { kept, thrifty } from './net.js';
import { POINT_MODELS, accuracy, addRidgeWind, alerts, forecast, lastForecast, recentForecast, tides, waves } from './place.js';
import { LAYERS, UNITS, compass, ticks } from './scales.js';

const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'style') node.style.cssText = v;
    else if (k in node) node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

// ---------------------------------------------------------------- cells

const linear = (c) => (c / 255 <= 0.04045 ? c / 3294.6 : ((c / 255 + 0.055) / 1.055) ** 2.4);

/** A table cell in the map's own colours, with whichever ink reads better on it: these two have a contrast of 4.5 or more on any colour. */
function tinted(ramp, value, html, cls) {
  const [r, g, b] = ramp.at(value), light = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b) > 0.1832;
  return `<td class="${cls}" style="background:rgb(${r},${g},${b});color:${light ? '#06031a' : '#fff'}">${html}</td>`;
}

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#${name}"/></svg>`;
const arrow = (from) => `<i class="arrow" style="transform:rotate(${Math.round(from + 180)}deg)" aria-hidden="true">\u2191</i>`; // a letter in our own font

// The weather signs once more as pictures for table cells. There are hundreds of them, and this way each one comes without any elements.
document.head.append(el('style', { textContent: [...document.querySelectorAll('symbol[stroke]')].map((sign) => {
  const svg = sign.outerHTML.replace('<symbol', '<svg xmlns="http://www.w3.org/2000/svg"').replace('</symbol', '</svg').replace('0 0 24 24', '-2 -2 28 28');
  return `.sky .${sign.id}{background-image:url("data:image/svg+xml,${encodeURIComponent(svg)}")}`;
}).join('\n') }));

/** WMO weather codes, as Open-Meteo sends them. */
function sky(code, day) {
  if (code >= 95) return ['i-thunder', 'Thunderstorm'];
  if (code >= 85 || (code >= 71 && code <= 77)) return ['i-snow', 'Snow'];
  if (code === 56 || code === 57 || code === 66 || code === 67) return ['i-sleet', 'Freezing rain'];
  if (code >= 80 || code === 63 || code === 65) return ['i-rain', 'Rain'];
  if (code >= 51) return ['i-drizzle', 'Light rain'];
  if (code >= 45) return ['i-fog', 'Fog'];
  if (code === 3) return ['i-cloud', 'Cloudy'];
  if (code >= 1) return code === 1 ? [day ? 'i-sun' : 'i-moon', 'Mostly clear'] : [day ? 'i-partly' : 'i-partly-night', 'Partly cloudy'];
  return [day ? 'i-sun' : 'i-moon', 'Clear'];
}

const PATIENCE = 6000; // ms to wait for a slow network before showing a forecast that is half a day old or more

const chartHeight = () => (matchMedia('(min-width: 900px)').matches ? 150 : 120); // px

export class Panel {
  /** `app` lends the current model, units, clock and time, and redraws the strip on request. */
  constructor(app) {
    Object.assign(this, { app, place: null, tab: 'hourly', field: 'temp', table: false, hidden: new Set() });
    for (const button of $('tabs').children) button.onclick = () => this.show(button.dataset.tab);
    $('alert').onclick = () => this.readAlerts();
  }

  get data() { return this.place?.data; }

  async open(place) {
    this.place = place;
    place.data = null;
    $('place').hidden = false;
    $('place-name').textContent = place.name;
    $('place-note').textContent = 'Loading the forecast';
    $('days').replaceChildren();
    $('days').hidden = true;
    $('alert').hidden = true;
    $('tab-sea').hidden = true;
    if (this.tab === 'sea') this.tab = 'hourly';
    if (this.field === 'ridge') this.field = 'wind';
    this.press();
    await this.load();
  }

  /**
   * Ask for the forecast, and at the same time for the extras that may or may not
   * apply here. A forecast kept from an earlier visit is shown until the new one is in.
   */
  async load() {
    const { place } = this, { lat, lon } = place, here = () => this.place === place;
    let shown, done = false;
    const ready = new Promise((resolve) => { shown = resolve; });
    const show = (data) => { place.data = data; this.app.placeReady(); this.draw(); shown(); };
    const ridge = (data, get) => (data.rest ??= addRidgeWind(data, lat, lon, get).then((high) => { data.high = high; }, () => { data.rest = null; }));
    let data = recentForecast(lat, lon);
    if (data) show(data); else if (!place.data) this.draw();

    alerts(lat, lon).then(
      (list) => { place.alerts = list; return false; },
      (error) => error.status !== 400 && error.status !== 404, // outside the US there is nothing to ask
    ).then(async (failed) => {
      await ready;
      if (!here()) return;
      this.drawAlert();
      if (failed !== Boolean(place.noAlerts)) { place.noAlerts = failed; this.draw(); }
    });
    waves(lat, lon).then(async (sea) => {
      const tide = await tides(lat, lon).catch(() => undefined); // null: no station near; undefined: no answer
      await ready;
      if (!here() || !(sea || tide)) return;
      Object.assign(place, { sea, tide });
      $('tab-sea').hidden = false;
      if (this.tab === 'sea') this.show('sea');
    }, () => {});

    if (!data) {
      if (!place.data) {
        lastForecast(lat, lon).then(async (old) => {
          if (!old) return;
          await Promise.all([ridge(old, kept), old.age > 12 * HOUR && pause(PATIENCE)]);
          if (here() && !done) show(old);
        }).catch(() => {}); // the new one is on its way
      }
      try { data = await forecast(lat, lon); } catch {
        if (here() && !place.data) $('place-note').textContent = navigator.onLine === false ? 'You are offline, and this place was not saved.' : 'The forecast did not load. Close this and try again.';
        return;
      }
      const rest = ridge(data);
      if (place.data?.high) await Promise.race([rest, pause(2000)]); // that row is on screen already: replace the table as a whole
      if (!here()) return;
      done = true;
      show(data);
    }
    if (data.high === undefined) {
      await ridge(data);
      if (!here() || place.data !== data) return;
      if (data.high) this.draw();
    }
    if (!thrifty()) setTimeout(() => { if (here() && !document.hidden) this.loadAccuracy(); }, 2500); // it takes a few seconds, so have it ready
  }

  close() {
    this.place = null;
    for (const id of ['place', 'days', 'below']) $(id).hidden = true;
    this.app.redrawStrip();
  }

  show(tab) {
    this.tab = tab;
    this.press();
    this.draw();
  }

  press() {
    for (const b of $('tabs').children) b.setAttribute('aria-pressed', b.dataset.tab === this.tab);
    if (this.tab === 'accuracy') this.loadAccuracy();
  }

  /** The model the table shows: the map's, or the first one that covers this spot. */
  get model() {
    const { models } = this.data;
    return models[this.app.model] ? this.app.model : POINT_MODELS.find((m) => models[m.id]).id;
  }

  draw() {
    if (!this.place) return; // without one, the strip has nothing of ours in it
    this.app.redrawStrip();
    this.drawBelow();
    if (!this.data) return;
    const { data, app } = this, size = UNITS.size[app.units.size];
    const notes = [`${Math.round(size.heightOf(data.elevation)).toLocaleString('en-US')} ${size.height}`];
    if (data.saved) notes.push(`saved copy from ${fromNow(data.saved).replace(/^now$/, 'a minute ago')}`);
    if (this.place.noAlerts) notes.push('warnings did not load');
    if (this.model !== app.model && this.tab === 'hourly') notes.push(`${app.modelName} does not cover this spot, showing ${POINT_MODELS.find((m) => m.id === this.model).name}`);
    if (data.high && this.tab === 'hourly') notes.push(`Ridge is ${data.models[this.model].ridge ? '' : 'ECMWF\u2019s '}open-air wind`);
    $('place-note').textContent = notes.join(' · ');
    $('days').hidden = this.tab !== 'hourly';
    this.drawDays();
    this.tick();
  }

  // -------------------------------------------------------------- days

  drawDays() {
    const { data, app } = this, m = data.models[this.model], days = new Map();
    data.time.forEach((t, i) => {
      if (i > m.last) return;
      const { key, h } = app.clock.parts(t);
      const d = days.get(key) ?? days.set(key, { key, t, lo: Infinity, hi: -Infinity, rain: 0, snow: 0, code: 0, n: 0 }).get(key);
      d.n++;
      if (m.temp[i] !== null) { d.lo = Math.min(d.lo, m.temp[i]); d.hi = Math.max(d.hi, m.temp[i]); }
      d.rain += m.rain[i] ?? 0;
      d.snow += m.snow[i] ?? 0;
      if (h >= 7 && h <= 19) d.code = Math.max(d.code, m.code[i] ?? 0);
    });
    const temp = UNITS.temp[app.units.temp], size = UNITS.size[app.units.size];
    $('days').replaceChildren(...[...days.values()].filter((d) => d.n > 11).map((d) => {
      const wet = d.snow >= 0.5 ? `${size.snowOf(d.snow).toFixed(size.snow === 'in' ? 1 : 0)} ${size.snow} snow` : size.rainOf(d.rain) >= (size.rain === 'in' ? 0.01 : 0.2) ? `${size.rainOf(d.rain).toFixed(size.rain === 'in' ? 2 : 1)} ${size.rain}` : '';
      const [glyph, words] = sky(d.code, 1), hi = Math.round(temp.of(d.hi)), lo = Math.round(temp.of(d.lo));
      const chip = el('button', { type: 'button', 'data-tip': words, 'aria-label': `${app.clock.date(d.t)}: ${words}, high ${hi}, low ${lo}${wet ? `, ${wet}` : ''}` });
      chip.dataset.key = d.key;
      chip.innerHTML = `<b>${app.clock.day(d.t)} ${+d.key.slice(8)}</b>${icon(glyph)}<span>${hi}° <i>${lo}°</i></span><small>${wet}</small>`;
      chip.onclick = () => app.goToDay(d.t);
      return chip;
    }));
  }

  // -------------------------------------------------------------- strip

  /** What the time strip should hold for the open tab. */
  strip() {
    if (!this.data || this.tab === 'accuracy') return {};
    const { data, app } = this, i0 = data.time.indexOf(app.start);
    const sun = data.sun, clock = app.clock;
    const base = {
      dayNote: (t) => {
        const s = sun.find((x) => clock.parts(x.up).key === clock.parts(t).key);
        return s && s.up > 0 ? `Sun ${clock.minute(s.up)} to ${clock.minute(s.down)}` : '';
      },
    };
    if (this.tab === 'hourly') return { ...base, px: 40, group: 1, rows: this.hourly(i0), end: data.time[data.models[this.model].last] };
    if (this.tab === 'compare') return { ...base, ...(this.table ? this.compareTable(i0) : this.compareChart(i0)) };
    return { ...base, ...this.seaRows() };
  }

  hourly(i0) {
    const { units } = this.app, m = this.data.models[this.model];
    const temp = UNITS.temp[units.temp], wind = UNITS.wind[units.wind], size = UNITS.size[units.size];
    const inches = size.rain === 'in', none = (cls) => `<td class="${cls}"></td>`;
    const round = (x) => Math.round(x);
    const wet = (i) => { // rain without the water that falls as snow (7 cm of snow is 10 mm of water)
      const v = size.rainOf(Math.max(0, (m.rain[i] ?? 0) - (m.snow[i] ?? 0) / 0.7));
      return v >= (inches ? 0.005 : 0.05) ? v.toFixed(inches ? 2 : 1) : '';
    };
    const rows = [
      { name: '<span class="sr">Sky</span>', cls: 'sky', cell: (i, c) => { const [g, words] = sky(m.code[i0 + i], m.day[i0 + i]); return m.code[i0 + i] === null ? none(c) : `<td class="${g}${c}" data-tip="${words}"><span class="sr">${words}</span></td>`; } },
      { name: `Temp <i>${temp.label}</i>`, cls: 'temp', cell: (i, c) => { const v = m.temp[i0 + i]; return v === null ? none(c) : tinted(LAYERS.temp.ramp, v, `${round(temp.of(v))}°`, c); } },
      { name: 'Feels', cls: 'feels', cell: (i, c) => { const v = m.feels[i0 + i]; return v === null ? none(c) : `<td class="${c}">${round(temp.of(v))}°</td>`; } },
      {
        name: `Rain <i>${size.rain}</i>`, cls: 'rain', cell: (i, c) => {
          const amount = wet(i0 + i), chance = m.chance[i0 + i];
          return `<td class="${c}">${amount ? `<b>${amount}</b>` : ''}${chance >= 10 ? `<small>${chance}%</small>` : ''}</td>`;
        },
      },
    ];
    if (m.snow.slice(i0, m.last + 1).some((x) => x >= 0.1)) {
      rows.push({ name: `Snow <i>${size.snow}</i>`, cls: 'snow', cell: (i, c) => { const v = size.snowOf(m.snow[i0 + i] ?? 0); return `<td class="${c}">${v >= 0.05 ? v.toFixed(1) : ''}</td>`; } });
    }
    rows.push({ name: `Wind <i>${wind.label}</i>`, cls: 'wind', cell: (i, c) => { const v = m.wind[i0 + i], d = m.dir[i0 + i]; return v === null ? none(c) : tinted(LAYERS.wind.ramp, v, `${arrow(d ?? 0)}${round(wind.of(v))}<span class="sr"> from ${compass(d ?? 0)}</span>`, c); } });
    const r = m.ridge ? m : this.data.models.ecmwf; // the NWS blend has no wind aloft, so it borrows ECMWF's
    if (this.data.high && r?.ridge) {
      rows.push({ name: `Ridge <i>${wind.label}</i>`, cls: 'wind', cell: (i, c) => { const v = r.ridge[i0 + i]; return v === null || v === undefined ? none(c) : tinted(LAYERS.wind.ramp, v, `${arrow(r.ridgeDir[i0 + i])}${round(wind.of(v))}`, c); } });
    }
    if (m.gust.some((x) => x !== null)) {
      rows.push({ name: 'Gusts', cls: 'gust', cell: (i, c) => { const v = m.gust[i0 + i]; return v === null || v === undefined ? none(c) : tinted(LAYERS.gust.ramp, v, round(wind.of(v)), c); } });
    }
    return rows;
  }

  // -------------------------------------------------------------- comparing models

  /** One line per model for the chosen measure, in the reader's units. Rain adds up from now on. */
  series(i0) {
    const { units } = this.app, { models, time } = this.data;
    const { of, digits, ramp } = {
      temp: { of: UNITS.temp[units.temp].of, digits: 0, ramp: LAYERS.temp.ramp },
      wind: { of: UNITS.wind[units.wind].of, digits: 0, ramp: LAYERS.wind.ramp },
      gust: { of: UNITS.wind[units.wind].of, digits: 0, ramp: LAYERS.gust.ramp },
      ridge: { of: UNITS.wind[units.wind].of, digits: 0, ramp: LAYERS.wind.ramp },
      rain: { of: UNITS.size[units.size].rainOf, digits: units.size === 'US' ? 2 : 1, ramp: null },
    }[this.field];
    this.digits = digits;
    this.ramp = ramp;
    return POINT_MODELS.filter((m) => models[m.id]?.[this.field]?.some((x) => x !== null)).map((m) => {
      const from = models[m.id], raw = from[this.field].slice(i0, from.last + 1);
      let sum = 0;
      const metric = this.field === 'rain' ? raw.map((x, i) => (i ? sum += x ?? 0 : 0)) : raw;
      return { ...m, metric, values: metric.map((x) => (x === null ? null : of(x))), end: time[from.last] };
    });
  }

  get unit() {
    const { units } = this.app;
    return { temp: UNITS.temp[units.temp].label, rain: UNITS.size[units.size].rain }[this.field] ?? UNITS.wind[units.wind].label;
  }

  compareChart(i0) {
    const px = 8, H = chartHeight(), all = this.lines = this.series(i0), seen = all.filter((s) => !this.hidden.has(s.id));
    const n = Math.max(...all.map((s) => s.values.length)), values = (seen.length ? seen : all).flatMap((s) => s.values).filter((x) => x !== null);
    const marks = ticks(this.field === 'temp' ? Math.min(...values) : 0, Math.max(...values, this.field === 'rain' ? (this.unit === 'in' ? 0.1 : 2) : 1));
    const lo = marks[0], hi = marks[marks.length - 1], y = (v) => +(H - 8 - (v - lo) / (hi - lo) * (H - 18)).toFixed(1);
    const path = ({ values: line }) => {
      let d = '', pen = 'M';
      line.forEach((v, i) => { if (v === null) { pen = 'M'; return; } d += `${pen}${i * px},${y(v)}`; pen = 'L'; });
      return d;
    };
    const grid = marks.map((v) => `<path class="grid" d="M0,${y(v)}H${n * px}"/>`).join('');
    const paths = seen.map((s) => `<path d="${path(s)}" stroke="${s.colour}"/>`).join('');
    const axis = marks.map((v) => `<text x="56" y="${y(v) + 3.5}">${+v.toFixed(2)}</text>`).join('');
    const chart = `<svg width="${n * px}" height="${H}" role="img" aria-label="${this.fieldName} from ${seen.length} models. Choose Table for the numbers.">${grid}${paths}</svg>`;
    return { px, group: 6, end: Math.max(...all.map((s) => s.end)), rows: [{ name: `<svg width="62" height="${H}" aria-hidden="true">${axis}</svg>`, cls: 'lines', chart }] };
  }

  compareTable(i0) {
    const all = this.lines = this.series(i0);
    const rows = all.map((s) => ({
      name: s.name, cls: 'model',
      cell: (i, c) => {
        const v = s.values[i];
        if (v === null || v === undefined) return `<td class="${c}"></td>`;
        const text = v.toFixed(this.digits);
        return this.ramp ? tinted(this.ramp, s.metric[i], text, c) : `<td class="${c}">${text}</td>`;
      },
    }));
    return { px: 40, group: 1, end: Math.max(...all.map((s) => s.end)), rows };
  }

  get fieldName() { return { temp: 'Temperature', wind: 'Wind', gust: 'Gusts', ridge: 'Ridge wind', rain: 'Rain so far' }[this.field]; }

  // -------------------------------------------------------------- waves and tide

  seaRows() {
    const { sea, tide } = this.place, { units, start } = this.app, size = UNITS.size[units.size], px = 20, rows = [];
    const ends = [];
    if (tide) {
      const p = tide.points, end = Math.floor(p[p.length - 1].t / HOUR) * HOUR, n = (end - start) / HOUR, H = 96;
      ends.push(end);
      const all = p.map((q) => q.v), lo = Math.min(...all), hi = Math.max(...all), y = (v) => 84 - (v - lo) / (hi - lo) * 53, x = (t) => (t - start) / HOUR * px;
      let k = 0, line = '';
      for (let i = 0; i <= n * 3; i++) { // a cosine between each high and low, every 20 minutes
        const t = start + i * HOUR / 3;
        while (k < p.length - 2 && p[k + 1].t < t) k++;
        const a = p[k], b = p[k + 1], v = a.v + (b.v - a.v) * (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))))) / 2;
        line += `${i ? 'L' : 'M'}${x(t).toFixed(1)},${y(v).toFixed(1)}`;
      }
      const labels = p.filter((q) => q.t > start && q.t < end).map((q) => `<text x="${x(q.t).toFixed(1)}" y="${(y(q.v) - 16).toFixed(1)}"><tspan class="strong">${size.heightOf(q.v).toFixed(1)} ${size.height}</tspan><tspan x="${x(q.t).toFixed(1)}" dy="10">${this.app.clock.minute(q.t)}</tspan></text>`).join('');
      rows.push({ name: 'Tide', cls: 'tide', chart: `<svg width="${n * px}" height="${H}" role="img" aria-label="Tide at ${tide.name.replace(/[<>&"]/g, '')}"><path class="area" d="${line}L${n * px},${H}L0,${H}Z"/><path class="edge" d="${line}"/>${labels}</svg>` });
    }
    if (sea) {
      const i0 = sea.time.findLastIndex((t) => t <= start), get = (key, i) => sea[key][i0 + i];
      ends.push(sea.time[sea.time.length - 1]);
      const cell = (key, fn) => (i, c, len) => { const v = get(key, i); return v === null || v === undefined ? `<td colspan="${len}" class="${c}"></td>` : fn(v, i, c).replace('<td', `<td colspan="${len}"`); };
      rows.push(
        { name: `Waves <i>${size.height}</i>`, cls: 'waves', cell: cell('height', (v, i, c) => tinted(LAYERS.waves.ramp, v, `${arrow(get('dir', i) ?? 0)}${size.heightOf(v).toFixed(1)}`, c)) },
        { name: 'Period <i>s</i>', cls: 'period', cell: cell('period', (v, i, c) => `<td class="${c}">${Math.round(v)}</td>`) },
        { name: `Swell <i>${size.height}</i>`, cls: 'swell', cell: cell('swell', (v, i, c) => `<td class="${c}">${size.heightOf(v).toFixed(1)}<small>${Math.round(get('swellPeriod', i) ?? 0)} s</small></td>`) },
      );
    }
    return { px, group: 3, rows, end: Math.min(...ends) };
  }

  // -------------------------------------------------------------- under the strip

  drawBelow() {
    const box = $('below'), { tab, place, app } = this;
    box.hidden = tab === 'hourly' || !(this.data || tab === 'accuracy');
    if (box.hidden) return;
    if (tab === 'compare') {
      const pick = (key, label) => el('button', { type: 'button', 'aria-pressed': this.field === key, onclick: () => { this.field = key; this.draw(); } }, label);
      const readout = el('ul', { class: 'readout' }, ...(this.lines ?? []).map((s) => {
        const value = el('b');
        s.show = (t) => { const v = s.values[Math.round((t - app.start) / HOUR)]; value.textContent = v === null || v === undefined ? '–' : `${v.toFixed(this.digits)}${this.field === 'temp' ? '°' : ''}`; };
        const toggle = el('button', { type: 'button', 'aria-pressed': !this.hidden.has(s.id), 'data-tip': `Show or hide ${s.name}`, onclick: () => { this.hidden[this.hidden.has(s.id) ? 'delete' : 'add'](s.id); this.draw(); } },
          el('i', { style: `background:${s.colour}` }), el('span', {}, s.name), value);
        return el('li', {}, toggle);
      }));
      box.replaceChildren(
        el('div', { class: 'bar' },
          el('div', { class: 'seg', role: 'group', 'aria-label': 'Measure' }, pick('temp', 'Temp'), pick('wind', 'Wind'), pick('gust', 'Gusts'), this.data.high ? pick('ridge', 'Ridge') : null, pick('rain', 'Rain')),
          el('button', { type: 'button', class: 'chip', 'aria-pressed': this.table, onclick: () => { this.table = !this.table; this.draw(); } }, 'Table')),
        this.table ? '' : readout,
        el('p', { class: 'fine' }, el('span', { id: 'readout-time' }), { rain: `${this.unit}, added up from now`, ridge: `${this.unit}, wind in open air at this height, as on an exposed summit` }[this.field] ?? this.unit));
    } else if (tab === 'accuracy') {
      box.replaceChildren(place.accuracy && this.data ? this.accuracyTable(place.accuracy) : el('p', { class: 'fine' }, place.accuracyNote ?? 'Comparing the last few days of forecasts with a nearby weather station. This takes a few seconds.'));
    } else if (tab === 'sea') {
      const { sea, tide } = place, { units } = app, temp = UNITS.temp[units.temp], bits = [];
      const water = sea?.water.find((x) => x !== null);
      if (water !== undefined) bits.push(`Water ${Math.round(temp.of(water))}${temp.label}.`);
      if (tide) bits.push(`Tide at ${tide.name}, ${this.far(tide.km)} away.`);
      else bits.push(tide === null ? `No NOAA tide station within ${units.size === 'US' ? '25 miles' : '40 km'}.` : 'Tide times did not load.');
      if (sea) bits.push('Waves are for open water; a sheltered beach sees less.');
      box.replaceChildren(el('p', { class: 'fine' }, bits.join(' ')));
    }
  }

  far(km) { return this.app.units.size === 'US' ? `${(km / 1.609).toFixed(km < 16 ? 1 : 0)} mi` : `${km.toFixed(km < 10 ? 1 : 0)} km`; }

  async loadAccuracy() {
    const { place } = this;
    if (!place || place.checked || place.checking) return;
    place.checking = true;
    place.accuracyNote = null;
    try {
      place.accuracy = await accuracy(place.lat, place.lon);
      place.checked = true;
      if (!place.accuracy) place.accuracyNote = 'No weather station near here has enough readings to compare with.';
    } catch (error) {
      place.checked = error.status === 404;
      place.accuracyNote = place.checked ? 'This comparison uses US weather stations, so it is not available here.' : 'The station readings did not load. Open this tab again to retry.';
    }
    place.checking = false;
    if (this.place === place && this.tab === 'accuracy') this.drawBelow();
  }

  accuracyTable({ station, models, days }) {
    const { units } = this.app, wind = UNITS.wind[units.wind], warm = units.temp === 'F' ? 1.8 : 1;
    const misses = (key) => models.flatMap((m) => m[key]?.miss ?? []);
    const bar = (score, key, of, over, under) => {
      if (!score) return el('td', {}, 'no data');
      const lean = Math.abs(score.lean) < 0.4 * score.miss ? '' : `too ${score.lean > 0 ? over : under}`; // blank when it misses both ways
      return el('td', {}, el('span', { class: 'miss' }, el('i', { style: `width:${(score.miss / Math.max(...misses(key)) * 100).toFixed(0)}%` })), el(score.miss === Math.min(...misses(key)) ? 'b' : 'span', {}, of(score.miss).toFixed(1)), el('small', {}, lean));
    };
    const [town, field = town] = station.name.split(/, (.*)/); // "Hawthorne, Hawthorne Municipal Airport"
    const size = UNITS.size[units.size], drop = size.heightOf(station.height - this.data.elevation); // a valley airport says little about a summit
    const higher = Math.abs(drop) > size.heightOf(150) ? ` and ${Math.abs(Math.round(drop / 100) * 100).toLocaleString('en-US')} ${size.height} ${drop > 0 ? 'higher' : 'lower'}` : '';
    return el('div', { class: 'accuracy' },
      el('p', {}, `Average miss of day-ahead forecasts at ${field.includes(town) ? field : station.name}, ${this.far(station.km)} away${higher}, over the last ${days.toFixed(0)} days. Bold is closest.`),
      el('table', {},
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Model'), el('th', { scope: 'col' }, `Temperature, ${UNITS.temp[units.temp].label}`), el('th', { scope: 'col' }, `Wind, ${wind.label}`))),
        el('tbody', {}, ...models.map((m) => el('tr', {}, el('th', { scope: 'row' }, m.name),
          bar(m.temp, 'temp', (x) => x * warm, 'warm', 'cool'), bar(m.wind, 'wind', wind.of, 'windy', 'calm'))))));
  }

  // -------------------------------------------------------------- following the clock

  /** The time changed, or the mouse is over another hour. */
  tick(hover = null) {
    if (!this.data) return;
    const { app } = this, t = Math.round((hover ?? app.time) / HOUR) * HOUR, { key } = app.clock.parts(t);
    for (const chip of $('days').children) {
      const on = chip.dataset.key === key;
      if (on && chip.getAttribute('aria-pressed') !== 'true' && hover === null) {
        const box = $('days'), left = chip.offsetLeft - box.offsetLeft;
        if (left < box.scrollLeft || left + chip.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = left - 40;
      }
      chip.setAttribute('aria-pressed', on);
    }
    if (this.tab === 'compare' && !$('below').hidden) {
      for (const s of this.lines ?? []) s.show?.(t);
      const label = $('readout-time');
      if (label) label.textContent = `${app.clock.date(t)}, ${app.clock.hour(t)} · `;
    }
  }

  // -------------------------------------------------------------- warnings

  drawAlert() {
    const list = this.place.alerts ?? [], button = $('alert');
    button.hidden = !list.length;
    if (!list.length) return;
    const [first, ...more] = list, { clock } = this.app;
    button.replaceChildren(el('b', {}, first.event), ` until ${clock.day(first.to)} ${clock.hour(first.to)}${more.length ? `, and ${more.length} more` : ''}`);
  }

  readAlerts() {
    const { clock } = this.app;
    $('alerts-list').replaceChildren(...this.place.alerts.map((a) => el('section', {},
      el('h3', {}, a.event), el('p', { class: 'fine' }, `${clock.date(a.from)}, ${clock.minute(a.from)} to ${clock.date(a.to)}, ${clock.minute(a.to)} · ${a.office}`), el('p', { class: 'wire' }, a.text))));
    $('alerts').showModal();
  }
}
