const CACHE_NAME = 'mi-hogar-v5.0.0';

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './src/styles/app.css',
  './src/config.js',
  './src/main.js',
  './src/domain/constants.js',
  './src/domain/currency.js',
  './src/domain/calculations.js',
  './src/domain/dates.js',
  './src/domain/pantry.js',
  './src/comparator/normalization.js',
  './src/comparator/compare-engine.js',
  './src/comparator/comparator-service.js',
  './src/comparator/sources/open-prices-provider.js',
  './src/comparator/sources/odepa-provider.js',
  './src/comparator/sources/sernac-provider.js',
  './src/comparator/sources/household-history-provider.js',
  './src/comparator/sources/supabase-catalog-provider.js',
  './src/comparator/sources/official-retail-adapter.js',
  './src/receipts/receipt-parser.js',
  './src/receipts/receipt-ocr.js',
  './src/data/types.js',
  './src/data/storage-adapter.js',
  './src/data/indexeddb-adapter.js',
  './src/data/supabase-client.js',
  './src/data/household-service.js',
  './src/data/supabase-cloud-store.js',
  './src/data/supabase-realtime.js',
  './src/data/sync-engine.js',
  './src/data/migration.js',
  './src/data/supabase-adapter.stub.js',
  './src/data/repository.js',
  './src/data/seed.js',
  './src/ui/icons.js',
  './src/ui/toast.js',
  './src/ui/modals.js',
  './src/ui/auth-modals.js',
  './src/ui/household-modals.js',
  './src/ui/comparator-modals.js',
  './src/ui/pantry-modals.js',
  './src/ui/receipt-modals.js',
  './src/ui/views/inicio.js',
  './src/ui/views/compras.js',
  './src/ui/views/despensa.js',
  './src/ui/views/comparador.js',
  './src/ui/views/presupuesto.js',
  './src/ui/views/historial.js',
  './src/ui/views/ajustes.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((oldKey) => caches.delete(oldKey))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Navigation requests: network-first, fallback to cached index.html
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', clone));
          return response;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Static assets: network-first so updates on GitHub Pages appear immediately, with offline cache fallback
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      })
      .catch(() => caches.match(request))
  );
});
