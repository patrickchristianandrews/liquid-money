const CACHE = 'liquid-money-shell-v12';
const SHELL = ['./', './manifest.webmanifest', './icon.svg', './rules/tax-tables.json', './rules/release.json', './wasm/sql-wasm.wasm'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Never cache financial API responses in the Service Worker cache!
  if (url.pathname.startsWith('/api/')) return;

  // Network-first so pushed app updates & tax-tables.json updates arrive immediately,
  // with full offline fallback so Liquid Money works indefinitely offline!
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (event.request.method === 'GET' && res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then((c) => c.put(event.request, clone));
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
