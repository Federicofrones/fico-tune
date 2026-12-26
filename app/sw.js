const CACHE = 'fico-tune-v2.2';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './js/ferrite-link.js?v=2.2',
  './js/transport.js?v=2.2',
  './js/app.js?v=2.2',
  './js/sections.js?v=2.2',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network-First con respaldo offline: cada recarga con internet descarga al instante la última versión desplegada,
// actualiza la caché local y sigue funcionando 100 % offline en el campo sin conexión.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
