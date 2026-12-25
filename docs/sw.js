/* VRFlow static app-shell service worker. No media, blobs, range requests or user data are cached. */
const CACHE_VERSION = '1.1.0';
const CACHE_PREFIX = 'vrflow-static-';
const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`;

const ASSET_PATHS = [
  './',
  './index.html',
  './css/style.css',
  './manifest.webmanifest',
  './assets/icons/icon.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
  './assets/icons/apple-touch-icon.png',
  './js/main.js',
  './js/config.js',
  './js/camera.js',
  './js/projection.js',
  './js/detector.js',
  './js/storage.js',
  './js/performance.js',
  './js/player.js',
  './js/gestures.js',
  './js/renderer.js',
  './js/mp4probe.js',
  './js/calibration.js',
  './js/shaders/vertex.glsl',
  './js/shaders/fragment.glsl',
];

const scopeUrl = new URL('./', self.location.href);
const assetUrls = ASSET_PATHS.map((item) => new URL(item, self.location.href).href);
const allowedPaths = new Set(assetUrls.map((item) => new URL(item).pathname));
const indexUrl = new URL('./index.html', self.location.href).href;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const requests = assetUrls.map((url) => new Request(url, { cache: 'reload' }));
    await cache.addAll(requests);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(scopeUrl.pathname)) return;
  if (request.headers.has('range')) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = (await cache.match(assetUrls[0])) || (await cache.match(indexUrl));
      if (cached) return cached;
      return fetch(request);
    })());
    return;
  }

  // Only prelisted static assets are eligible. Any HTTP video/media URL,
  // query API, blob or user-provided resource is left completely untouched.
  if (!allowedPaths.has(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(url.pathname);
    if (cached) return cached;
    return fetch(request);
  })());
});
