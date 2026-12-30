const CACHE = 'fico-tune-v3.2.0';
const ASSETS = [
  './',
  './index.html',
  './radio-ble-264.html','./radio-ble.html','./zonas.html','./mapa-notam.html','./mapa.html','./map/leaflet.css','./map/leaflet.js','./map/plata.js?v=3.2.0','./cabina.html','./clima.html','./tormentas.html','./js/storm.js?v=3.2.0','./mapa-claro.html','./map/deck.css?v=3.2.0','./js/deck.js?v=3.2.0','./map/plata.css',
  './vuelos-254.html',
  './js/flights.js?v=3.2.0',
  './js/readers.js?v=2.5',
  './js/cockpit.js?v=2.5',
  './decoder-notices.txt',
  './js/weather.js?v=2.5',
  './manifest.webmanifest',
  './js/ferrite-link.js?v=2.5',
  './js/transport.js?v=3.2.0',
  './js/app.js?v=3.2.0',
  './js/sections.js?v=2.5',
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
      .then((ks) => Promise.all(ks.filter((k) => k.startsWith('fico-tune-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network-First con respaldo offline: cada recarga con internet descarga al instante la última versión desplegada,
// actualiza la caché local y sigue funcionando 100 % offline en el campo sin conexión.
self.addEventListener('fetch', (e) => {
  if (new URL(e.request.url).pathname.includes('/api/adsb/') || new URL(e.request.url).origin !== location.origin || e.request.method !== 'GET') return;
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
