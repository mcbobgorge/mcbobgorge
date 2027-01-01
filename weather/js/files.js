// Forecast files of which only the needed pieces are downloaded.

import { OmDataType, OmFileReader } from '../vendor/om/file-reader.js';
import { ask, bucket, listing, pump, together } from './net.js';

const ROOM = matchMedia('(max-width: 800px)').matches ? 24e6 : 60e6; // bytes of pieces to keep in memory
const SHELF = 'weather-maps', SHELF_ROOM = 40; // files kept on this device, so that the map is there at once next time

// ---------------------------------------------------------------- folders

const folders = new Map(); // folder -> { at, files: Promise }
const listed = new Map(); // path -> { size, stamp }

/** Look up the sizes of these files in a folder with one request. False when one of them has not been published (yet). */
export async function published(folder, names) {
  const here = () => names.every((name) => listed.has(folder + name));
  let list = folders.get(folder);
  if (!here() && (!list || Date.now() - list.at > 3 * 60e3)) {
    list = { at: Date.now(), files: listing(folder).then((files) => { for (const [path, about] of files) listed.set(path, about); }) };
    folders.set(folder, list);
    list.files.catch(() => folders.delete(folder));
  }
  await list?.files;
  return here();
}

// ---------------------------------------------------------------- files

const shelved = new Set(); // addresses of the files that this device keeps something of
(async () => {
  try { for (const { url } of await (await caches.open(SHELF)).keys()) shelved.add(url); } catch { /* no storage here, as in a private window */ }
})();

const notKept = () => Object.assign(new Error('This is not kept on this device.'), { later: Infinity });

/** A file on the server, with the pieces that have arrived so far. All of them are from one version of it. */
class PartFile {
  /**
   * `end` is how much of its end to fetch first: its labels, and the lists of where the
   * numbers are. Or else `lists` is the stretch where those are, counted from the end.
   */
  constructor(path, { end, lists }) {
    Object.assign(this, { path, end, lists, coming: [], rank: { now: 4, spare: true }, woken: null, labels: null, users: 0 });
    this.forget();
  }

  forget() {
    this.root?.then((root) => root.dispose(), () => {});
    Object.assign(this, { version: {}, size: 0, stamp: 0, bytes: 0, pieces: new Map(), blocks: [], measuring: null, root: null });
  }

  /** As long as `read` is at work, this file is not thrown out to make room for others. */
  async use(read) {
    this.users++;
    try { return await read(); } finally { this.users--; }
  }

  /** There is a new version on the server: start over. */
  replaced() {
    this.forget();
    listed.delete(this.path);
    folders.delete(this.path.slice(0, this.path.lastIndexOf('/') + 1));
    return new Error(`${this.path} was replaced while being read`);
  }

  /** The piece that holds these bytes, if it is here. Lists come in larger blocks, of which any part may be asked for. */
  find(from, to) {
    const piece = this.pieces.get(from);
    return piece && piece.from + piece.bytes.length >= to ? piece : this.blocks.find((b) => b.from <= from && b.from + b.bytes.length >= to);
  }

  /** Its size and labels serve every reader, so they come as soon as the most urgent one needs them. */
  hurry(rank) {
    if (rank.now >= this.rank.now) return;
    Object.assign(this.rank, { now: rank.now, spare: rank.spare });
    pump();
  }

  /** The file's size: from this device, from a list of its folder, or else from the server. */
  measure() {
    return this.measuring ??= (async () => {
      if (shelved.has(bucket(this.path))) await this.wake();
      if (!this.size) this.check(listed.get(this.path) ?? await ask(this.path, null, { rank: this.rank }).reply);
      return this.size;
    })().catch((error) => { this.measuring = null; throw error; });
  }

  /** Whether what the server says still fits what is here. */
  check({ size, stamp }) {
    if (this.stamp && stamp && stamp !== this.stamp) throw this.replaced();
    this.stamp = stamp;
    this.size ||= size;
  }

  /** Fetch these [from, to] ranges, joining those with no more than `gap` bytes between them. */
  async load(ranges, { gap = 0, block = false, local = false, rank, signal }) {
    const waits = [], joined = [];
    let last = null; // what the next one may be joined to, unless something in between is here already
    for (const range of [...ranges].sort((a, b) => a[0] - b[0])) {
      const [from, to] = range;
      if (this.find(from, to)) { last = null; continue; }
      if (local) throw notKept();
      const piece = this.coming.find((c) => !c.stop.signal.aborted && c.from <= from && c.to >= to);
      if (piece) { piece.ranges.push(range); waits.push(this.join(piece, rank, signal)); last = null; } else if (last && from - last.to <= gap) { last.ranges.push(range); last.to = Math.max(last.to, to); } else joined.push(last = { from, to, ranges: [range] });
    }
    const slice = Math.max(15e3, Math.ceil(joined.reduce((sum, { from, to }) => sum + to - from, 0) / 12));
    const pieces = joined.map(({ from, to, ranges: parts }) => this.fetch(from, to, parts, { block, rank, slice }));
    for (const piece of pieces) waits.push(this.join(piece, rank, signal));
    together(pieces.flatMap(({ jobs }) => jobs));
    await Promise.all(waits);
  }

  /** A large piece travels as several slices side by side: on a fresh connection, a server sends only about 15 KB in one go. */
  fetch(from, to, ranges, { block, rank, slice }) {
    const stop = new AbortController(), n = Math.ceil((to - from) / slice), each = Math.ceil((to - from) / n), { version } = this;
    const jobs = Array.from({ length: n }, (_, i) => ask(this.path, [from + i * each, Math.min(to, from + (i + 1) * each)], { rank, signal: stop.signal }));
    const piece = { from, to, ranges, stop, readers: 0, jobs };
    this.coming.push(piece);
    piece.done = Promise.all(jobs.map((job) => job.reply)).then((replies) => {
      if (version !== this.version) throw new Error(`${this.path} has been replaced since`);
      const bytes = n > 1 ? new Uint8Array(to - from) : replies[0].bytes;
      replies.forEach((reply, i) => { this.check({ stamp: reply.stamp }); if (n > 1) bytes.set(reply.bytes, i * each); });
      this.bytes += bytes.length;
      if (!block) for (const [a, b] of piece.ranges) this.pieces.set(a, { from: a, bytes: bytes.subarray(a - from, b - from), version });
      if (block || piece.ranges.length > 1) this.blocks.push({ from, bytes, block: true, version }); // what lies in between came along: often it is the map right next to this one
    }).finally(() => this.coming.splice(this.coming.indexOf(piece), 1));
    piece.done.catch(() => {}); // whoever waits for it hears about it
    return piece;
  }

  /** Wait for a piece. It is called off once nobody waits for it any more. */
  join(piece, rank, signal) {
    piece.readers++;
    for (const { ranks } of piece.jobs) ranks.push(rank);
    pump();
    return new Promise((resolve, reject) => {
      const leave = () => { reject(signal.reason); if (--piece.readers === 0) piece.stop.abort(signal.reason); };
      if (signal?.aborted) return leave();
      signal?.addEventListener('abort', leave, { once: true });
      piece.done.then(resolve, reject).finally(() => signal?.removeEventListener('abort', leave));
    });
  }

  // -------------------------------------------------------------- kept on this device

  /** Take back what this device kept of it. */
  wake() { return this.woken ??= this.restore(); }

  async restore() {
    try {
      const r = await (await caches.open(SHELF)).match(bucket(this.path));
      if (!r) return;
      const { size, stamp, pieces } = JSON.parse(r.headers.get('x-pieces')), all = new Uint8Array(await r.arrayBuffer());
      if ([listed.get(this.path)?.stamp, this.stamp].some((newer) => newer && newer !== stamp)) return;
      let at = 0;
      for (const [from, length, block] of pieces) {
        const piece = { from, bytes: all.subarray(at, at += length), block: Boolean(block), version: this.version };
        if (block) this.blocks.push(piece); else this.pieces.set(from, piece);
      }
      Object.assign(this, { size, stamp, bytes: this.bytes + all.length });
    } catch { /* no storage here, as in a private window */ }
  }

  /** Keep these pieces for the next visit, in place of what was kept of this file before. */
  async save(used) {
    if (!this.size || this.saved === used) return;
    this.saved = used;
    const pieces = [...new Set([...this.labels ?? [], ...used])].filter(({ version }) => version === this.version), about = JSON.stringify({ size: this.size, stamp: this.stamp, pieces: pieces.map(({ from, bytes, block }) => [from, bytes.length, block ? 1 : 0]) });
    if (this.about === about) return;
    this.about = about;
    try {
      const shelf = await caches.open(SHELF);
      await shelf.put(bucket(this.path), new Response(new Blob(pieces.map((p) => p.bytes)), { headers: { 'x-pieces': about } }));
      shelved.add(bucket(this.path));
      const all = await shelf.keys(); // oldest first
      await Promise.all(all.slice(0, -SHELF_ROOM).map((old) => shelf.delete(old)));
    } catch { /* the storage is full or off */ }
  }
}

const files = new Map(); // path -> PartFile, least recently used first

export function fileAt(path, options) {
  const file = files.get(path) ?? new PartFile(path, options);
  files.delete(path);
  files.set(path, file);
  let total = 0;
  for (const { bytes } of files.values()) total += bytes;
  for (const [key, old] of files) {
    if (total <= ROOM || old === file) break;
    if (old.users) continue;
    total -= old.bytes;
    files.delete(key);
    old.forget();
  }
  return file;
}

// ---------------------------------------------------------------- reading

/**
 * One read of a file, in the terms Open-Meteo's reader uses. The reader asks for
 * the lists first. Then it says which pieces of data it needs, and these are only
 * noted down, so that `unpack` can fetch them all in one go.
 */
export class Reading {
  /**
   * `ahead` is how much further to read when a list is not here yet, because the
   * next one sits right behind it. `local` is for what this device kept, and no more.
   * `used` notes which pieces it took.
   */
  constructor(file, { rank = file.rank, signal, ahead = 0, local = false, used = new Set() } = {}) { Object.assign(this, { file, rank, signal, ahead, local, used, needs: [] }); }

  async count() {
    const { file, rank, local } = this;
    if (!local) { file.hurry(rank); return file.measure(); }
    await file.wake();
    if (!file.size) throw notKept();
    return file.size;
  }

  getCachedBytes(from, n) {
    const piece = this.file.find(from, from + n);
    if (!piece) return undefined;
    this.used.add(piece);
    return piece.bytes.subarray(from - piece.from, from - piece.from + n);
  }

  isCached(from, n) { return Boolean(this.file.find(from, from + n)); }

  async getBytes(from, n) {
    const { file, rank, signal, local } = this;
    if (!this.isCached(from, n)) {
      const size = await this.count(), tail = Math.max(0, size - file.end), lists = file.lists?.map((back) => size - back);
      if (!this.isCached(from, n)) await file.load(from < tail ? [[from, Math.min(size, from + Math.max(n, this.ahead))]] : lists?.[0] > 0 ? [[tail, size], lists] : [[tail, size]], { block: true, local, rank, signal });
    }
    return this.getCachedBytes(from, n);
  }

  async collectPrefetchRanges(ranges) {
    for (const { offset, size } of ranges) this.needs.push([offset, offset + size]);
    return [];
  }

  async close() {}
}

const relay = new MessageChannel(), waiting = [];
let since = 0;
relay.port1.onmessage = () => { since = performance.now(); waiting.shift()(); };

/** Long work is cut into slices of a few milliseconds, so that the page keeps answering to fingers. */
async function breathe() {
  if (performance.now() - since > 7) await new Promise((done) => { waiting.push(done); relay.port2.postMessage(0); });
}

/** The numbers at a list of spots, for one hour, or for all `hours` of a file that holds a whole run. No more than `most` bytes are fetched for it. */
export async function unpack(variable, reading, { spots, count }, { hours = 0, most = Infinity }) {
  const { file, rank, signal, local } = reading, each = hours || 1, out = new Float32Array(count * each);
  const ranges = (spot) => (hours ? [...spot.ranges, { start: 0, end: hours }] : spot.ranges);
  for (const spot of spots) { await variable.readPrefetch({ ranges: ranges(spot), signal }); await breathe(); }
  if (reading.needs.reduce((sum, [from, to]) => sum + to - from, 0) > most) throw new Error(`${file.path} takes too much`);
  await file.load(reading.needs, { gap: 4e3, local, rank, signal }); // ECMWF's pieces lie close together. Joining those of others would take ten times as many bytes.
  for (const spot of spots) {
    const output = out.subarray(spot.at * each, (spot.at + spot.count) * each);
    await variable.readInto({ type: OmDataType.FloatArray, ranges: ranges(spot), output, signal });
    await breathe();
  }
  return out;
}

/** The reader for a file, opened once. */
export async function open(file, { rank, local }) {
  if (!local) file.hurry(rank);
  if (file.root) return file.root;
  const reading = new Reading(file, { local }), root = OmFileReader.create(reading);
  if (local) { // this may well fail, so nobody else should wait for it
    const mine = await root;
    if (file.root) { mine.dispose(); return file.root; }
    reading.local = false; // from now on it serves everyone
  }
  file.labels = reading.used;
  return file.root = root.catch((error) => { file.root = null; throw error; });
}
