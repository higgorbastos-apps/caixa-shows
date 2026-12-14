/* Caixa dos Shows — Service Worker (funcionamento offline) */
const CACHE_NAME = 'caixa-dos-shows-v1';
const ASSETS = [
  './',
  './index.html',
  './css/styles.css',
  './js/finance.js',
  './js/db.js',
  './js/app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (ev) => {
  ev.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (ev) => {
  // remove caches de versões antigas sem apagar dados do usuário (IndexedDB)
  ev.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (ev) => {
  if (ev.request.method !== 'GET') return;
  ev.respondWith(
    caches.match(ev.request).then(cached => cached || fetch(ev.request).then(resp => {
      const copy = resp.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(ev.request, copy));
      return resp;
    }).catch(() => cached))
  );
});
