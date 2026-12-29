// Keeps the page usable without a signal: the page itself, and the last forecast
// for each place. Maps, radar and tides still need a connection.

const PAGE = 'weather-page', PLACES = 'weather-places';
const KEEP = 40; // forecasts
const PATIENCE = 6000; // ms to wait for a slow network before showing the saved copy

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.url.startsWith(self.registration.scope)) {
    // "no-cache" asks the server whether its copy is newer, so an update never arrives half old, half new.
    event.respondWith(freshOrSaved(event, PAGE, () => fetch(request, { cache: 'no-cache' }), (cache, r) => cache.put(bare(request.url), r)));
  } else if (request.url.startsWith('https://api.open-meteo.com/v1/forecast?')) {
    event.respondWith(freshOrSaved(event, PLACES, () => fetch(request), saveForecast));
  }
});

/** The first visit loads before this worker exists, so the page sends a list of what it loaded. */
self.addEventListener('message', (event) => {
  event.waitUntil(caches.open(PAGE).then((cache) => Promise.all(event.data.map(async (url) => {
    if (url.startsWith(self.registration.scope) && !(await cache.match(bare(url)))) await cache.add(bare(url));
  }))));
});

const bare = (url) => url.split(/[?#]/)[0];

/** The network's answer, or the saved copy when there is no signal, an error, or a long wait. */
async function freshOrSaved(event, name, ask, save) {
  const cache = await caches.open(name), saved = await cache.match(name === PAGE ? bare(event.request.url) : event.request);
  const fresh = ask().then((r) => {
    if (r.ok) event.waitUntil(save(cache, r.clone(), event.request));
    else if (saved) throw new Error(`${r.status} from ${event.request.url}`);
    return r;
  });
  if (!saved) return fresh;
  event.waitUntil(fresh.catch(() => {})); // let a slow answer finish and be saved for next time
  return Promise.race([fresh, new Promise((done) => setTimeout(done, PATIENCE, saved))]).catch(() => saved);
}

async function saveForecast(cache, response, request) {
  const headers = { 'content-type': 'application/json', 'x-saved': String(Date.now()) }; // js/place.js reads this
  await cache.put(request, new Response(await response.blob(), { headers }));
  const all = await cache.keys(); // oldest first
  await Promise.all(all.slice(0, -KEEP).map((old) => cache.delete(old)));
}
