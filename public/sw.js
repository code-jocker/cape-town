/* Cape Town K Hotel service worker.
 * Version bump forces clients to discard stale frontend modules and fetch the
 * current API routing code after a Hosting deployment.
 */
const VERSION = 'ep-v5';
const STATIC = `${VERSION}-static`;
const RUNTIME = `${VERSION}-runtime`;

const PRECACHE = [
  '/menu',
  '/kitchen/index.html',
  '/waiter/index.html',
  '/manager/index.html',
  '/login.html',
  '/offline.html',
  '/shared/base.css',
  '/shared/browser-check.js',
  '/shared/api.js',
  '/shared/audio.js',
  '/shared/auth.js',
  '/shared/dom.js',
  '/shared/format.js',
  '/shared/i18n.js',
  '/shared/socket.js',
  '/shared/store.js',
  '/shared/theme.js',
  '/shared/haptics.js',
  '/shared/pull-to-refresh.js',
  '/customer/style.css',
  '/customer/menu.js',
  '/customer/cart.js',
  '/customer/tracker.js',
  '/kitchen/kitchen.css',
  '/kitchen/kitchen.js',
  '/waiter/waiter.css',
  '/waiter/waiter.js',
  '/manager/manager.css',
  '/manager/manager.js',
  '/manager/ui.js',
  '/manager/views/audit.js',
  '/manager/views/dashboard.js',
  '/manager/views/menu.js',
  '/manager/views/orders.js',
  '/manager/views/promos.js',
  '/manager/views/reports.js',
  '/manager/views/settings.js',
  '/manager/views/staff.js',
  '/manager/views/tables.js',
  '/login.js',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/logo.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC)
      .then((cache) => Promise.all(PRECACHE.map((url) => cache.add(url).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => !key.startsWith(VERSION)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/api/')) {
    if (url.pathname === '/api/public/menu') event.respondWith(networkFirst(req, RUNTIME));
    return;
  }
  if (req.mode === 'navigate' || url.pathname === '/menu') {
    event.respondWith(networkFirst(req, STATIC, ['/offline.html']));
    return;
  }
  event.respondWith(staleWhileRevalidate(req, STATIC));
});

async function matchCache(cacheName, key) {
  try { return await caches.match(key, { cacheName }); }
  catch { return undefined; }
}
function putCache(cacheName, req, res) {
  try { caches.open(cacheName).then((cache) => cache.put(req, res.clone())).catch(() => {}); }
  catch { /* ignore cache failures */ }
}
function offlineResponse() {
  return new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
}
async function networkFirst(req, cacheName, fallbacks = []) {
  try {
    const fresh = await fetch(req);
    if (fresh && fresh.ok) putCache(cacheName, req, fresh);
    return fresh;
  } catch {
    for (const key of [req, ...fallbacks]) {
      const cached = await matchCache(cacheName, key);
      if (cached) return cached;
    }
    return offlineResponse();
  }
}
async function staleWhileRevalidate(req, cacheName) {
  const cached = await matchCache(cacheName, req);
  fetch(req).then((res) => { if (res && res.ok) putCache(cacheName, req, res); }).catch(() => {});
  if (cached) return cached;
  try { return await fetch(req); }
  catch { return offlineResponse(); }
}
