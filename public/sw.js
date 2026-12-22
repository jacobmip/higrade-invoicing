// v1.98.0
// Service worker for HI Grade Invoicing.
// Strategy:
//   - HTML (navigation): network-first, so a fresh deploy shows up on the very
//     next open instead of being "one launch behind". v1.98.0: the network gets
//     HTML_TIMEOUT_MS to answer; after that the last good copy is served and the
//     fetch finishes in the background. Before, a weak signal left the app on a
//     white screen for as long as the request hung.
//   - Static assets (JS/CSS/fonts/images): cache-first — safe because Vite
//     fingerprints filenames, so a new deploy fetches new hashes automatically.
//   - API and Supabase requests: network-only (never cache live data).
//   - On activation: take control immediately and prune old bundles. v1.98.0:
//     activation used to delete EVERY cache, and this file changes on every
//     release, so each release threw away the bundle the page had just
//     downloaded and the next two launches both pulled 1.5 MB over the air. The
//     cached HTML fallback above also needs its bundle to still be there.
//   - The version comment on line 1 is updated with every release so this file's
//     bytes change on each deploy and browsers detect a new service worker.

const CACHE = 'higrade-v2';
const HTML_TIMEOUT_MS = 2000;
// How many /assets/ files to keep. A release is about six, so this is the last
// several releases; anything older is unreachable from any HTML still cached.
const MAX_ASSETS = 36;

const NEVER_CACHE = [
  'supabase.co',
  '/api/',
  'resend.com',
  'googleapis.com',
  'fonts.gstatic.com',   // allow font CSS below but not binary blobs
];

function isNeverCache(url) {
  return NEVER_CACHE.some(p => url.includes(p));
}

self.addEventListener('install', (e) => {
  // Skip waiting so the new SW activates as soon as it installs.
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // Caches from an older naming scheme go entirely.
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await pruneAssets();
    await self.clients.claim();
  })());
});

// Cache.keys() comes back oldest first, so dropping from the front keeps the
// newest bundles.
async function pruneAssets() {
  try {
    const cache = await caches.open(CACHE);
    const assets = (await cache.keys()).filter(r => new URL(r.url).pathname.startsWith('/assets/'));
    const extra = assets.length - MAX_ASSETS;
    for (let i = 0; i < extra; i++) await cache.delete(assets[i]);
  } catch {}
}

self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = request.url;

  // Only handle GET requests.
  if (request.method !== 'GET') return;

  // Never cache live data or API calls.
  if (isNeverCache(url)) return;

  // Navigation requests (HTML) — network-first so a new deploy loads right
  // away; fall back to cache when the network is slow or unavailable.
  if (request.mode === 'navigate') {
    e.respondWith(networkFirst(request, e));
    return;
  }

  // Static assets (JS/CSS/fonts/images) — cache-first (hashed filenames ensure freshness).
  e.respondWith(cacheFirst(request));
});

// vercel.json rewrites every unknown path to index.html, so a bundle that no
// longer exists comes back as a 200 HTML page. Storing that under the bundle's
// URL would break the app on every later launch.
function cacheable(request, response) {
  if (!response.ok) return false;
  const isAsset = new URL(request.url).pathname.startsWith('/assets/');
  const type = response.headers.get('content-type') || '';
  return !(isAsset && type.includes('text/html'));
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (cacheable(request, response)) {
      const cache = await caches.open(CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    return cached || new Response('Offline', { status: 503 });
  }
}

async function networkFirst(request, event) {
  const cache = await caches.open(CACHE);
  // Every app route is the same index.html, so the copy stored for "/" stands
  // in for any path that was never opened before.
  const fromCache = async () => (await cache.match(request)) || (await cache.match('/'));
  const fromNetwork = fetch(request).then(response => {
    if (response.ok) cache.put(request, response.clone());
    return response;
  });
  // Keep the worker alive until the slow fetch lands, so the next launch has
  // the new HTML even when this one was served from cache.
  event.waitUntil(fromNetwork.catch(() => {}));
  const timedOut = new Promise(resolve => setTimeout(() => resolve(null), HTML_TIMEOUT_MS));
  try {
    const response = await Promise.race([fromNetwork, timedOut]);
    if (response) return response;
    return (await fromCache()) || (await fromNetwork);
  } catch {
    return (await fromCache()) || new Response('Offline', { status: 503 });
  }
}
