// Opens the page from this device, so that it is there at once, with or without a
// signal. (What it shows comes from elsewhere: js/net.js and js/files.js keep that.)
//
// A version of the page is only ever used as a whole. `files.json`, which build.py
// writes, lists every file with its SHA-256, and a version counts as complete once
// all of them have arrived and match. So a visit never gets half an update. A newer
// version is fetched while the page is open and is used from then on. Should the
// list ever go missing, the page comes from the server again, as if this was not here.

const SHELF = 'weather-page-'; // and the version
const FORMER = 'weather-page'; // what this worker kept before there were versions
const home = self.registration.scope, LIST = `${home}files.json`;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method === 'GET' && request.url.startsWith(home) && bare(request.url) !== LIST) event.respondWith(answer(request));
});

/** The page is up and asks whether there is a newer version. */
self.addEventListener('message', (event) => event.waitUntil(renew(event.source)));

const bare = (url) => url.split(/[?#]/)[0];
const address = (url) => (bare(url) === home ? `${home}index.html` : bare(url));

let using = null; // the version that the last visit was opened with

async function answer(request) {
  if (request.mode === 'navigate' || !using) using = newest();
  const saved = await using.then((shelf) => shelf?.match(address(request.url))).catch(() => undefined); // trouble with the storage is no reason to fail
  // "no-cache" asks the server whether its copy is newer than the one in the browser's own cache.
  return saved ?? fetch(request, { cache: 'no-cache' }).catch(async (error) => {
    const former = await caches.match(bare(request.url));
    if (!former) throw error;
    return former;
  });
}

/** The newest version that is complete, or null. */
async function newest() {
  for (const name of (await caches.keys()).filter((key) => key.startsWith(SHELF)).reverse()) {
    const shelf = await caches.open(name);
    if (await shelf.match(LIST)) return shelf;
  }
  return null;
}

let renewing = null;
const renew = (page) => (renewing ??= update(page).catch(() => {}).finally(() => { renewing = null; })); // no signal, or the site is just being updated: next time

async function update(page) {
  const reply = await fetch(LIST, { cache: 'no-cache' });
  if (reply.status === 404) for (const key of await caches.keys()) if (key.startsWith(SHELF)) await caches.delete(key);
  if (!reply.ok) return;
  const text = await reply.text(), files = JSON.parse(text), have = await newest(), old = await (await have?.match(LIST))?.text();
  if (text === old) return;
  const name = SHELF + (await digest(new TextEncoder().encode(text))).slice(0, 12), known = old ? JSON.parse(old) : {};
  await caches.delete(name); // left over from an attempt that broke off
  const shelf = await caches.open(name);
  try {
    await Promise.all(Object.entries(files).map(async ([path, sum]) => {
      const url = home + path, same = known[path] === sum && await have.match(url);
      await shelf.put(url, same || await download(url, sum));
    }));
  } catch (error) {
    await caches.delete(name);
    throw error;
  }
  await shelf.put(LIST, new Response(text)); // last, because it marks the version as complete
  for (const key of await caches.keys()) if (key !== name && (key === FORMER || key.startsWith(SHELF))) await caches.delete(key);
  if (old) page?.postMessage('newer');
}

/** A file exactly as listed: from the browser's own cache if that has it, or else from the server. */
async function download(url, sum) {
  for (const cache of ['default', 'reload']) {
    const reply = await fetch(url, { cache }), bytes = await reply.arrayBuffer();
    if (reply.ok && await digest(bytes) === sum) return new Response(bytes, { headers: { 'content-type': reply.headers.get('content-type') } });
  }
  throw new Error(`${url} is not the version in the list`);
}

const digest = async (bytes) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
