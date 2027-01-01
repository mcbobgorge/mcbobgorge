// Fetching: what someone is waiting for goes first, small pieces travel side by
// side, and a request that never gets a reply is sent again.

/**
 * Keep at something until one attempt works. Now and then a reply never comes, so
 * after 8 seconds of silence this asks again, and 16 seconds later once more. The
 * earlier requests keep going, because the connection may only be slow, and the
 * first good reply wins. An attempt calls `heard` when its reply begins to arrive:
 * that earns it more time. An error marked `final` is not worth a second try.
 * `handle` is given a function that asks a second time at once.
 */
export function insist(attempt, { tries = 3, limit = 60e3, signal, from, handle }) {
  const over = new AbortController();
  let asked = 0, failed = 0, next, end;
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    signal?.addEventListener('abort', () => reject(signal.reason), { signal: over.signal });
    end = setTimeout(() => reject(new Error(`No reply from ${from}`)), limit);
    const ask = async () => {
      const turn = ++asked, again = (wait) => { if (turn === asked && turn < tries) { clearTimeout(next); next = setTimeout(ask, wait); } };
      again(8e3 * turn);
      try {
        resolve(await attempt(over.signal, () => again(20e3), turn));
      } catch (error) {
        if (over.signal.aborted) return;
        if (error.final || ++failed === tries) reject(error); else again(800 * turn);
      }
    };
    ask();
    handle?.(() => { if (asked === 1 && !over.signal.aborted) ask(); });
  }).finally(() => { clearTimeout(next); clearTimeout(end); over.abort(); });
}

function refusal(status, host) {
  return Object.assign(new Error(`${status} from ${host}`), { status, final: status < 500 && status !== 429 });
}

export function getText(url, options) {
  const { host } = new URL(url);
  return insist(async (signal, heard) => {
    const r = await fetch(url, { signal });
    if (!r.ok) throw refusal(r.status, host);
    heard();
    return r.text();
  }, { ...options, from: host });
}

export const getJson = async (url, options) => JSON.parse(await getText(url, options));

// ---------------------------------------------------------------- answers kept on this device

const SHELF = 'weather-places', SHELF_ROOM = 80;

/** What this device kept of an earlier answer, with the time it is from in `saved`, or null. */
export async function kept(url) {
  try {
    const r = await (await caches.open(SHELF)).match(url);
    return r ? Object.assign(await r.json(), { saved: +r.headers.get('x-saved') }) : null;
  } catch { return null; /* no storage here, as in a private window */ }
}

const asking = new Map(); // address -> promise

/** Ask for some JSON and keep it. A copy younger than `fresh` milliseconds will do instead, and any copy when there is no answer. */
export function getKept(url, fresh) {
  if (!asking.has(url)) asking.set(url, askOrKept(url, fresh).finally(() => asking.delete(url)));
  return asking.get(url);
}

async function askOrKept(url, fresh) {
  const old = await kept(url);
  if (old && Date.now() - old.saved < fresh) return old;
  let text;
  try { text = await getText(url); } catch (error) { if (old) return old; throw error; }
  const data = JSON.parse(text);
  put(url, text);
  return data;
}

async function put(url, text) {
  try {
    const shelf = await caches.open(SHELF);
    await shelf.put(url, new Response(text, { headers: { 'content-type': 'application/json', 'x-saved': String(Date.now()) } }));
    const all = await shelf.keys(); // oldest first
    await Promise.all(all.slice(0, -SHELF_ROOM).map((old) => shelf.delete(old)));
  } catch { /* the storage is full or off */ }
}

// ---------------------------------------------------------------- Open-Meteo's public files

/** The same files under three names. Browsers open six connections to each, which matters when a map is made of a hundred small pieces. */
const lanes = ['', '.us-west-2', '.dualstack.us-west-2'].map((region) => ({ host: `openmeteo.s3${region}.amazonaws.com`, busy: 0, warming: 0, idle: [], misses: 0 }));
const EACH = 6, QUIET = 5500; // these servers hang up after 6 seconds without a request
const jobs = []; // not sent yet, in the order they were asked for
const sent = new Set(); // on their way
let came = 0; // when the last thing arrived that someone was waiting for
export let spared = 0; // bytes fetched so far before anyone asked for them

export const bucket = (path) => `https://${lanes[0].host}/${path}`;

/**
 * Ask for a few bytes of a file, or only for its size when there is no range. The
 * reply is { size, bytes, stamp }, where `stamp` is when the file was written.
 * `rank.now` says how badly it is wanted, which can change while it waits its turn:
 * 0 to show now, 1 to show right after that, 2 for what is one tap away, 3 for the
 * other hours of what is on screen, 4 for the rest. `rank.spare` marks what nobody
 * asked for. `signal` calls it off, unless it is small and on its way: then it is here
 * sooner than a new request would be.
 */
export function ask(path, range, { rank, signal } = {}) {
  const ranks = [rank]; // of everyone who waits for it
  const size = range ? range[1] - range[0] : 0;
  const job = { path, range, ranks, signal, size, large: size > 64e3, gone: false, get rank() { return Math.min(...ranks.map((r) => r.now)); } };
  job.reply = new Promise((resolve, reject) => Object.assign(job, { resolve, reject }));
  signal?.addEventListener('abort', () => {
    const i = jobs.indexOf(job);
    if (i >= 0) jobs.splice(i, 1); else if (!job.large) return;
    job.gone = true;
    job.reject(signal.reason);
  }, { once: true });
  jobs.push(job);
  pump();
  return job;
}

/** On a slow or metered connection, nothing is fetched that nobody asked for. */
export function thrifty() {
  const { connection } = navigator;
  return Boolean(connection?.saveData || /2g|3g/.test(connection?.effectiveType));
}

/** How many connections of a lane are open and free. `idle` holds when each was last used, and the browser takes the latest first. */
const free = (lane) => lane.idle.filter((t) => performance.now() - t < QUIET).length;

let question = null;

/**
 * Something is about to happen: open the connections again that have been closed in
 * the meantime. A new one takes as long as two answers. The question asked for this is
 * of no consequence, and low priority lets any real request have the connection first.
 */
export function warmUp(path = question) {
  question = path;
  if (!path || thrifty()) return;
  for (const lane of lanes) {
    for (let n = lane.busy + lane.warming + free(lane); n < 4; n++) {
      lane.warming++;
      fetch(`https://${lane.host}/${path}`, { method: 'HEAD', cache: 'no-store', priority: 'low' }).then(() => lane.idle.push(performance.now()), () => {}).finally(() => { lane.warming--; });
    }
  }
}

/**
 * Whether one more may go out. While someone waits for a picture, less urgent things
 * leave a few connections free, and only go along as long as all that is on its way
 * is small: too much at once and the line drops some of it, which costs half a second.
 */
function mayGo({ rank }) {
  if (rank === 0) return true;
  const going = [0, 0, 0, 0, 0];
  let bytes = 0;
  for (const job of sent) { going[job.rank]++; bytes += job.size; }
  if (performance.now() - came < 50) going[0]++; // the next question often follows from the last answer
  const before = going.slice(0, rank).some(Boolean), small = bytes < 60e3;
  if (rank === 4) return !before && (going[4] < 2 * EACH || (small && going[4] < 3 * EACH - 1));
  return !before || (going[rank] < 2 * EACH && (small || rank === 1));
}

/** Send what there is room for. Called again after a rank has changed. */
export function pump() {
  for (;;) {
    // A connection that is open already answers sooner than a new one. A name that keeps failing is left alone.
    const lane = lanes.filter((l, i) => l.busy < EACH && (i === 0 || l.misses < 3)).sort((a, b) => (free(b) > 0) - (free(a) > 0) || a.busy - b.busy)[0];
    const ready = lane && jobs.filter(mayGo);
    if (!ready?.length) return;
    const job = ready.reduce((a, b) => (b.rank < a.rank ? b : a));
    jobs.splice(jobs.indexOf(job), 1);
    send(job, lane);
  }
}

async function send(job, lane) {
  const { path, range } = job;
  lane.busy++;
  lane.idle.pop();
  sent.add(job);
  job.began = performance.now();
  if (job.ranks.every(({ spare }) => spare)) spared += job.size;
  try {
    job.resolve(await insist(async (signal, heard, turn) => {
      const via = lanes[(lanes.indexOf(lane) + turn - 1) % lanes.length]; // a second try takes another road
      try {
        // "no-store", because Chrome's cache makes requests for parts of one file wait for each other.
        const r = await fetch(`https://${via.host}/${path}`, { cache: 'no-store', signal, ...(range ? { headers: { Range: `bytes=${range[0]}-${range[1] - 1}` } } : { method: 'HEAD' }) });
        if (r.status !== (range ? 206 : 200)) throw refusal(r.status, via.host);
        heard();
        const bytes = range ? new Uint8Array(await r.arrayBuffer()) : null, size = +r.headers.get('content-length');
        if (range ? bytes.length !== range[1] - range[0] : !size) throw new Error(`Incomplete reply from ${via.host}`);
        via.misses = 0;
        return { size, bytes, stamp: Date.parse(r.headers.get('last-modified')) };
      } catch (error) {
        if (!error.status && !signal.aborted) via.misses++;
        throw error;
      }
    }, { from: lane.host, signal: job.large ? job.signal : undefined, handle: (again) => { job.again = again; } }));
  } catch (error) {
    job.reject(error);
  }
  lane.busy--;
  lane.idle = [...lane.idle.slice(1 - EACH), performance.now()];
  sent.delete(job);
  if (job.rank === 0) { came = performance.now(); setTimeout(pump, 60); }
  pump();
}

/**
 * Requests that go out together should come back together. When most are here, one
 * that takes much longer has lost something on the way. The server needs more than
 * half a second to notice and mend that, so asking a second time is quicker.
 */
export function together(jobs) {
  const took = [], most = Math.ceil(jobs.length * 0.7);
  if (jobs.length < 4) return;
  for (const job of jobs) {
    job.reply.then(() => {
      took.push(performance.now() - job.began);
      job.gone = true;
      if (took.length !== most) return;
      const usual = took.sort((a, b) => a - b)[most >> 1];
      for (const late of jobs) if (late.again && !late.gone) setTimeout(() => !late.gone && late.again(), Math.max(0, late.began + 1.5 * usual + 50 - performance.now()));
    }, () => {});
  }
}

/** Every file in a folder, with its size and date: one request instead of one per file. */
export function listing(folder) {
  const { host } = lanes[0];
  return insist(async (signal, heard) => {
    const r = await fetch(bucket(`?list-type=2&prefix=${folder}`), { cache: 'no-store', signal });
    if (!r.ok) throw refusal(r.status, host);
    heard();
    const files = (await r.text()).split('<Contents>').slice(1).map((entry) => (tag) => entry.match(`<${tag}>([^<]*)`)?.[1]);
    return new Map(files.map((get) => [get('Key'), { size: +get('Size'), stamp: Date.parse(get('LastModified')) }]));
  }, { from: host });
}
