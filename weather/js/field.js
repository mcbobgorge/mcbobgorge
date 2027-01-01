// The forecast map. It shows the best picture that memory holds for the hour asked
// for, and loads what is missing: first that hour, then every hour of the same view,
// then the other layers. So only the first look at a place waits for the network.

import { MODELS, Series, cellAt, foresee, forgive, hourCost, hoursOf, keepHour, latSpanOf, news, readHour, sizeUp, timeline } from './data.js';
import { spared, thrifty } from './net.js';
import { LAYERS, paint } from './scales.js';

const HOUR = 3600e3, DAY = 24 * HOUR;
const phone = matchMedia('(max-width: 800px)').matches;
const HOURS = phone ? 48e6 : 160e6, RUNS = phone ? 64e6 : 160e6, MADE = phone ? 16e6 : 64e6; // bytes to keep in memory
const TOTAL = phone ? 15e6 : 80e6; // the most to download in a visit before anyone asks for it
const AFFORD = phone ? 2.5e6 : 8e6; // of that, for all hours of the map on screen
const SPARE = phone ? 2.5e6 : 8e6; // and for other layers and the rest, for each view
const PATH = phone ? 3 : 2, WORTH = phone ? 4e6 : 12e6, SPARE_MOVED = phone ? 6e6 : 24e6; // the same two once someone moves through time there, which shows when they have looked at so many hours
const SOON = phone ? 1e6 : 2e6, STAY = 3500; // so much of the rest at once, and more when the view has stayed for so many milliseconds
const DEAR = 5e5, DEAR_MOVED = phone ? 5e5 : 8e6; // the most for all hours of another layer, before and after that
const HEAVY = 300e3; // from this size on, a single hour is worth a stand-in while it loads
const CHOICE = phone ? 400e3 : 2e6; // the most to download per variable for each entry of a menu

/** The two hours around a time in a list, and how far it is from one to the other. */
function bracket(steps, t) {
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

const sceneOf = (domain, { layer, level, view, w, h }) => ({ domain, layer, level, view, w, h, id: `${domain}|${layer}${level || ''}|${view.key}|${w}x${h}` });
/** What to draw `q` from: the real thing, or its lighter copy where a single hour of that is heavy. Null when the model has no such map. */
function sceneFor(q) {
  const { layer, level, view } = q, model = MODELS[q.model], domain = model.domain(layer, { span: latSpanOf(view), level }), lighter = model.rough?.(layer, level);
  const fine = domain && sceneOf(domain, q);
  return fine && lighter && hourCost(fine) > HEAVY ? sceneOf(lighter, q) : fine;
}

const hourId = (scene, step) => `${step.path}|${scene.id}`;
const runId = (scene, run) => `${run}|${scene.id}`;
const sizeOf = (picture) => Object.values(picture).reduce((n, { byteLength }) => n + byteLength, 0);

/** Drop entries until the rest fits: those with the highest `score` first, and of equals what was used longest ago. */
function trim(store, most, score = () => 0) {
  let total = 0;
  for (const { bytes } of store.values()) total += bytes;
  if (total <= most) return;
  for (const [id, { bytes }] of [...store].sort(([, a], [, b]) => score(b) - score(a))) {
    if (total <= most || store.size < 3) break;
    store.delete(id);
    total -= bytes;
  }
}

/** Look something up and mark it as used just now. */
function take(store, id) {
  const hit = store.get(id);
  if (hit) { store.delete(id); store.set(id, hit); }
  return hit;
}

export class Field {
  /**
   * `onPaint` runs after each repaint, `onStatus` when loading starts, stops or fails, `onCalm` when there is time to
   * fetch something ahead. `early` says whether a new picture has to wait, because the map is still on its way there.
   */
  constructor(overlay, { onPaint, onStatus, onCalm, early }) {
    Object.assign(this, { overlay, onPaint, onStatus, onCalm, early, want: null, shown: null, calm: null, steady: null, purse: null, offered: null });
    this.hours = new Map(); // single hours: id -> { picture, bytes, used, scene, t, asked }
    this.runs = new Map(); // whole runs, from which the picture of any hour is made in a moment: id -> Series
    this.made = new Map(); // the last of those pictures, for when someone comes back to one and its run is gone
    this.loading = new Map(); // id -> { control, rank }
    this.failed = new Map(); // id -> { times, until }
    news.addEventListener('hours', () => this.refresh());
  }

  /** Show `q`: { layer, level, model, view, w, h, t, playing, quick }. Safe to call on every scroll event. */
  show(q) {
    const { layer, level, view } = q, model = MODELS[q.model];
    const domain = model.domain(layer, { span: latSpanOf(view), level }), lighter = model.rough?.(layer, level);
    if (!domain) return this.stop();
    const fine = sceneOf(domain, q), rough = lighter && lighter !== domain ? sceneOf(lighter, q) : null;
    if (this.want?.view.key !== view.key || this.want.model !== q.model) this.rest(true);
    if (this.want?.fine.id !== fine.id) Object.assign(this, { since: performance.now(), visited: new Set() });
    if (!q.quick) this.visited.add(Math.round(q.t / HOUR));
    this.want = { ...q, fine, rough };
    for (const scene of [fine, rough]) {
      if (scene && !hoursOf(scene.domain) && (scene === fine || hourCost(fine) > HEAVY)) foresee(scene, q.t);
      if (scene) timeline(scene.domain).then((line) => { if (!line.checked) throw new Error('The list of hours did not load.'); }).catch((error) => { if (this.want?.fine.id === fine.id && !this.pick(this.want.t)?.ready) this.onStatus({ error }); });
    }
    this.refresh();
  }

  stop() {
    this.want = this.shown = null;
    for (const { control } of this.loading.values()) control.abort();
    this.loading.clear();
    this.offered?.control.abort();
    this.rest(true);
  }

  /** Take the picture away, because the next one will be of something else. */
  wipe() { this.shown = null; this.overlay.clear(); }

  retry() { this.failed.clear(); forgive(); }

  /** Show the best there is, then load what is better. */
  refresh() {
    if (!this.want) return;
    const best = this.pick(this.want.t);
    if (best && !this.early()) this.paint(best);
    if (this.want.quick) return; // the reader is still scrolling: show only what is in memory
    this.plan();
    this.report();
  }

  // -------------------------------------------------------------- what is in memory

  holds(scene, step) {
    const id = hourId(scene, step);
    return this.hours.has(id) || this.made.has(id) || Boolean(this.runs.get(runId(scene, step.run))?.has(step.t));
  }

  get(scene, step) {
    const id = hourId(scene, step), hit = take(this.hours, id) ?? take(this.made, id);
    if (hit) { hit.asked = true; return hit.picture; }
    const run = take(this.runs, runId(scene, step.run));
    if (!run?.has(step.t)) return null;
    run.asked = true;
    const picture = run.picture(step);
    this.made.set(id, { picture, bytes: sizeOf(picture) });
    return picture;
  }

  /** The best for a time: the exact map, or else the same from the run before, or the lighter copy. */
  pick(t) {
    const { fine, rough, quick, playing } = this.want, options = [];
    for (const scene of [fine, rough]) {
      const line = scene && hoursOf(scene.domain);
      for (const list of [line, line?.before]) {
        if (!list || (list !== line && t > list.end)) continue;
        const steps = list.steps(scene.layer), [i, j, f] = bracket(steps, t), a = steps[i], b = steps[j], here = [a, b].filter((s) => this.holds(scene, s)).length;
        options.push({ scene, a, b, f, here, ready: here === 2, whole: this.runs.has(runId(scene, a.run)) });
      }
    }
    const ready = options.filter((o) => o.ready);
    // In motion, a map that has every hour is better than a sharper one that comes and goes.
    return ((quick || playing) && ready.find((o) => o.whole)) || ready[0] || options.find((o) => o.here);
  }

  /** True when playing can move on to time `t`. */
  ready(t) { return Boolean(this.want && this.pick(t)?.ready); }

  paint({ scene, a: from, b: to, f, ready }) {
    let a = this.get(scene, from), b = from === to ? null : this.get(scene, to);
    trim(this.made, MADE);
    if (!a) { a = b; b = null; } else if (!b) f = 0;
    const { layer, level, view, w, h } = scene, last = this.shown;
    this.shown = { layer, level, view, w, h, a, b, f, run: from.run, t: this.want.t, ready };
    if (last && last.a === a && last.b === b && last.f === f && last.view === view) return;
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

  // -------------------------------------------------------------- loading

  /** Whether someone is going through the hours of this view. */
  get moved() { return this.want.playing || this.visited.size >= PATH; }

  blocked(id) { return this.failed.get(id)?.until > Date.now(); }

  async loadHour(scene, step, options) {
    const used = new Set(), picture = await readHour(scene, step, { ...options, used });
    this.hours.set(hourId(scene, step), { picture, bytes: sizeOf(picture), used: Math.abs(step.t - Date.now()) < HOUR ? used : null, scene, t: step.t, asked: !options.rank.spare });
    this.tidy();
  }

  /**
   * Make room. First goes what is of another view, then what nobody has asked for, beginning
   * with what is furthest in time, then the rest. What is on screen is the last to go.
   */
  tidy() {
    const { fine, rough, view, t } = this.want ?? {};
    for (const scene of [rough, fine]) {
      const place = this.place(scene, t);
      if (!place) continue;
      const { steps, i, j, id } = place;
      for (const hit of [take(this.runs, id), take(this.hours, hourId(scene, steps[i])), take(this.hours, hourId(scene, steps[j]))]) if (hit) hit.asked = true;
    }
    const score = (kept) => (kept.scene.view.key !== view?.key ? 1e15 : kept.asked ? -1 : Math.abs((kept.t ?? t) - t));
    trim(this.runs, RUNS, score);
    trim(this.hours, HOURS, score);
  }

  /**
   * Keep what is on screen for the next visit. Where that is not all hours, someone who
   * comes back soon should still find the present one at once, with every layer of it that is here.
   */
  async keep(exact, light) {
    const { scene, steps, i, j } = exact;
    for (const place of [light, exact]) await this.runs.get(place?.id)?.save();
    for (const step of this.runs.has(exact.id) ? [] : new Set([steps[i], steps[j]])) {
      const here = [...this.hours].filter(([id, { used }]) => used && id.startsWith(`${step.path}|`) && id.includes(`|${scene.view.key}|`));
      if (here.length) await keepHour(scene, step, here.flatMap(([, { used }]) => [...used]));
    }
  }

  /** What this device kept of a run comes first: it is the quickest, and it is there without a signal too. */
  async loadRun(scene, line, run, options) {
    const series = new Series(scene, line, run);
    await series.load({ ...options, local: true }).catch((error) => { if (options.local) throw error; return series.load(options); });
    this.runs.set(runId(scene, run), series);
    this.tidy();
  }

  /** Where a time falls in a scene's list, and whether all hours of that run are here, or are going to be. */
  place(scene, t) {
    const line = scene && hoursOf(scene.domain);
    if (!line) return null;
    const steps = line.steps(scene.layer), [i, j] = bracket(steps, t), { run } = steps[i], id = runId(scene, run);
    const { cost } = new Series(scene, line, run), most = !line.checked ? 1e9 : thrifty() ? AFFORD / 5 : this.moved ? WORTH : Math.min(AFFORD, TOTAL - spared); // what this device kept costs nothing
    return { scene, line, steps, i, j, run, id, cost, here: this.runs.has(id), coming: !this.blocked(id) && (this.loading.has(id) || cost <= most) };
  }

  /** Load what is missing for the time on screen, most urgent first, and call off what is no longer needed. */
  plan() {
    const { fine, rough, view, t, playing } = this.want, jobs = new Map(), fresh = performance.now() - this.since;
    if (this.purse?.view !== view.key) this.purse = { view: view.key, from: spared, since: performance.now() };
    const exact = this.place(fine, t), light = this.place(rough, t), heavy = light && hourCost(fine) > HEAVY;
    const something = this.pick(t)?.ready, near = fresh < 60 && this.mayBeHere(exact);
    // A list may be from the last visit. Until we know whether there is a newer run, show only what this device kept.
    const hours = ({ scene, line, steps }, from, to, rank = 0) => {
      for (const step of steps.slice(from, to + 1)) {
        const id = hourId(scene, step), kept = `kept ${id}`, local = !line.checked || this.loading.has(kept), name = local ? kept : id;
        if (!this.holds(scene, step) && !this.blocked(name)) jobs.set(name, { rank, spare: false, load: (o) => this.loadHour(scene, step, { ...o, local }) });
      }
    };
    const { purse } = this, whole = ({ scene, line, run, id, cost, here, coming }, rank) => {
      const local = !line.checked, name = local ? `kept ${id}` : id;
      if (here || !coming || this.blocked(name) || jobs.has(name)) return;
      jobs.set(name, { rank, spare: rank === 3 && !this.moved, load: async (o) => {
        const before = spared;
        await this.loadRun(scene, line, run, { ...o, local });
        purse.from += Math.min(cost, spared - before); // it has a limit of its own
      } });
    };
    if (playing) {
      const now = heavy && !exact?.here ? light : exact;
      if (now?.coming) whole(now, 0); else if (now && !now.here) hours(now, now.i, now.j + 5); // without whole runs, stay a few hours ahead
    } else {
      if (heavy && !something && !near) hours(light, light.i, light.j);
      // The exact hour, unless it comes with the rest in a moment and there is something to look at until then.
      if (exact && !near && (heavy || !(exact.coming && something && !this.loading.has(hourId(fine, exact.steps[exact.i]))))) hours(exact, exact.i, exact.j, heavy && !something ? 1 : 0);
    }
    if (heavy && !exact?.here) whole(light, 3);
    // Zoomed out the run is large, so it does not start before the hour itself is here. And with a lighter copy, it is only for someone who goes through the hours.
    const first = hourCost(fine) > HEAVY && !this.loading.has(exact?.id) && [exact?.i, exact?.j].some((k) => jobs.has(hourId(fine, exact?.steps[k] ?? {})));
    if (exact && !first && (!heavy || this.moved || !exact.line.checked)) whole(exact, 3);
    for (const [id, job] of jobs) {
      const now = this.loading.get(id)?.rank;
      if (now) Object.assign(now, { now: Math.min(now.now, job.rank), spare: now.spare && job.spare }); else this.start(id, job);
    }
    for (const [id, { control }] of this.loading) if (!jobs.has(id)) { this.loading.delete(id); control.abort(); }
    // What is one tap away does not wait for the other hours of this layer.
    const settled = !playing && exact?.line.checked && [...jobs.values()].every(({ rank }) => rank === 3);
    if (settled) this.lookAhead(exact, heavy ? light : null); else this.rest(playing);
  }

  /** After a small move, the numbers for the new view may all be in memory. That takes only a few milliseconds to find out. */
  mayBeHere(exact) {
    const near = exact?.coming && !exact.here && [...this.runs.values()].some(({ run, scene }) => run === exact.run && scene.domain === exact.scene.domain && scene.layer === exact.scene.layer && scene.level === exact.scene.level);
    if (near) setTimeout(() => this.refresh(), 70);
    return near;
  }

  async start(id, { rank, spare, load }) {
    const control = new AbortController(), entry = { control, rank: { now: rank, spare } };
    this.loading.set(id, entry);
    try {
      await load({ rank: entry.rank, signal: control.signal });
      this.failed.delete(id);
    } catch (error) {
      if (control.signal.aborted) return;
      const times = (this.failed.get(id)?.times ?? 0) + 1;
      // `later` marks what is no fault: a run that is not published as a whole yet, or was not kept on this device.
      this.failed.set(id, error.later ? { times: 0, until: Date.now() + error.later } : { times, until: times > 2 ? Infinity : Date.now() + 1200 });
      if (!error.later) { console.warn('A map did not load:', error); setTimeout(() => this.refresh(), 1250); }
    }
    if (this.loading.get(id) === entry) this.loading.delete(id);
    this.refresh();
  }

  report() {
    const { want, shown } = this, exact = this.place(want.fine, want.t);
    if (!exact?.line) return;
    const { scene, line, steps, i, j, run, id } = exact, pair = [steps[i], steps[j]], waiting = !pair.every((s) => this.holds(scene, s));
    const near = Boolean(shown?.ready && shown.t === want.t && shown.view === want.view); // the map shows this hour already, if not at its sharpest
    const lost = waiting && !this.loading.has(id) && pair.some((s) => this.failed.get(hourId(scene, s))?.until === Infinity);
    this.onStatus({ run: near ? shown.run : run, end: line.end, waiting, near, error: lost ? new Error('This hour did not load.') : null });
  }

  // -------------------------------------------------------------- before anyone asks

  /**
   * A menu has opened, or a finger is on a button: get each map ready that may be
   * chosen. `choices` are the same as for `show`.
   */
  offer(choices) {
    const key = choices.map(({ layer, level, model, view, t }) => [layer, level, model, view.key, t]).join('|');
    if (thrifty() || this.offered?.key === key) return;
    this.offered?.control.abort();
    const control = new AbortController(), { signal } = control, options = { rank: { now: 2 }, signal, most: choices.length > 1 ? CHOICE : Infinity };
    this.offered = { key, control };
    choices.forEach((q, i) => setTimeout(() => !signal.aborted && this.glimpse(q, options).catch(() => {}), 25 * i)); // one by one, so that the menu opens without a hitch
  }

  /** Load one hour of another map. */
  async glimpse(q, options) {
    const scene = sceneFor(q);
    if (!scene) return;
    if (!hoursOf(scene.domain)) foresee(scene, q.t);
    const steps = (await timeline(scene.domain)).steps(scene.layer), [i, j] = bracket(steps, q.t);
    await Promise.all([...new Set([i, j])].map((k) => this.holds(scene, steps[k]) || this.loadHour(scene, steps[k], options)));
  }

  /** Call off what nobody asked for, because something else is wanted now. Runs of this view carry on, unless `all` is to stop: they will do for the next hour too. */
  rest(all) {
    clearTimeout(this.calm?.timer);
    this.calm?.control.abort();
    this.calm = null;
    if (!all) return;
    this.steady?.control.abort();
    this.steady = null;
  }

  /** What is on screen is here. Keep it for the next visit, and fetch what is likely to be wanted next. */
  lookAhead(exact, light) {
    const { want } = this, key = !light && (exact.here || exact.coming) ? want.fine.id : `${want.fine.id}|${want.t}`; // where whole runs are too much, what comes next depends on the time
    if (this.calm?.key === key) { if (this.calm.begun) this.keep(exact, light); return; }
    this.rest();
    const control = new AbortController(), { signal } = control;
    this.steady ??= { control: new AbortController(), runs: new Map(), bytes: 0 };
    this.calm = { key, control, timer: setTimeout(async () => {
      this.calm.begun = true;
      this.keep(exact, light);
      if (thrifty() || document.hidden) return;
      this.onCalm();
      const jobs = this.guesses(exact, light);
      await Promise.all([1, 2, 3, 4].map(async () => {
        for (let job; !signal.aborted && (job = jobs.shift());) await job({ rank: { now: 4, spare: true }, signal }).catch(() => {}); // nobody asked for it, so nobody misses it
      }));
    }, 600) };
  }

  /** What may be wanted next, likeliest first, within a modest amount of data: a list of things to load. */
  guesses(exact, light) {
    const { want, purse, steady, moved } = this, { scene: fine, line, steps } = exact;
    const most = () => Math.min(purse.from + (moved ? SPARE_MOVED : SPARE), TOTAL), left = () => most() - spared - steady.bytes;
    /** Load one hour, or something else of a modest size that is not known beforehand. */
    const modest = async (o, read) => {
      if (o.rank.now > 2 && spared - purse.from > SOON) await new Promise((done) => { setTimeout(done, purse.since + STAY - performance.now()); });
      if (!o.signal.aborted && spared < most()) await read();
    };
    const load = async (scene, list, run, id) => {
      const { cost, lone } = new Series(scene, list, run), { signal } = steady.control, o = { rank: { now: 4, spare: true }, signal };
      if (this.runs.has(id)) return true;
      if (lone) return false;
      if (await this.loadRun(scene, list, run, { ...o, local: true }).then(() => true, () => false)) return true;
      if (signal.aborted || cost > Math.min(moved ? DEAR_MOVED : DEAR, left())) return false;
      steady.bytes += cost; // promised, but not here yet
      const done = await this.loadRun(scene, list, run, o).then(() => true, () => false);
      steady.bytes -= cost;
      await this.runs.get(id)?.save();
      return done;
    };
    /** All hours of a run, from this device if it kept them. False when that is too much, or not to be had. */
    const whole = (scene, list, run) => {
      const id = runId(scene, run);
      if (!steady.runs.has(id)) steady.runs.set(id, load(scene, list, run, id).finally(() => steady.runs.delete(id)));
      return steady.runs.get(id);
    };
    const hour = (scene, step) => (o) => modest(o, async () => {
      if (this.holds(scene, step)) return;
      await sizeUp(step);
      await this.loadHour(scene, step, o);
    });
    /** Another layer: all its hours, or only the present one where that is too much. With `soon`, just the present one, before anything else. */
    const layer = (name, soon) => async ({ signal, rank }) => {
      const o = { signal, rank: soon ? { now: 2, spare: true } : rank };
      const scene = name === fine.layer && !fine.level ? null : sceneFor({ ...want, layer: name, level: 0 });
      if (!scene) return;
      if (!hoursOf(scene.domain)) foresee(scene, want.t, o.rank);
      const list = await timeline(scene.domain), all = list.steps(name), [a, b] = bracket(all, want.t);
      if (soon || !await whole(scene, list, all[a].run)) for (const k of new Set([a, b])) await hour(scene, all[k])(o);
    };
    /** The last days of the forecast come from another run than the first ones. */
    const days = async () => {
      for (const at of [0, -1]) await (light ? whole(light.scene, light.line, light.steps.at(at).run) : whole(fine, line, steps.at(at).run));
    };
    /** The numbers outside the view, so that the map can be moved without waiting: of all hours, or only of the present one where that is too much. Zoomed out, they reach further. */
    const around = async (o) => {
      const { scene, line: list, steps: all, i: a, j: b, run, here, coming } = light ?? exact, { x0, x1, y0, y1, key } = scene.view, more = light ? 1.2 : 0.45, dx = (x1 - x0) * more, dy = (y1 - y0) * more;
      const wider = { ...scene, view: { x0: x0 - dx, x1: x1 + dx, y0: Math.max(0, y0 - dy), y1: Math.min(1, y1 + dy), key: `around ${key}` }, w: 120, h: 120 };
      if (light || !(here || coming)) return modest(o, () => Promise.all([...new Set([a, b])].map((k) => readHour(wider, all[k], { ...o, most: CHOICE / 2 }))));
      const series = new Series(wider, list, run);
      if (series.cost < left()) await series.load(o);
    };
    const main = ['rain', 'gust', 'temp', 'cloud'], layers = main.map((name) => layer(name)), others = [...['wind', 'waves', 'smoke'].map((name) => layer(name)), () => this.keep(exact, light)];
    const models = Object.values(MODELS).map((m) => m.domain(want.layer, { span: latSpanOf(want.view), level: want.level })).filter(Boolean).map((domain) => () => timeline(domain)); // which hours they have
    const near = light ?? exact;
    if (exact.here || near.here || near.coming) return [...main.map((name) => layer(name, true)), around, ...layers, ...others, days, ...models];
    const next = [1, 2, -1, 3, near.steps.findIndex((s) => s.t >= near.steps[near.i].t + DAY) - near.i, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23];
    const ahead = next.map((n) => near.steps[near.i + n]).filter(Boolean).map((step) => hour(near.scene, step));
    return [...main.map((name) => layer(name, true)), ...ahead.slice(0, 4), around, ...others, ...ahead.slice(4), ...models];
  }
}
