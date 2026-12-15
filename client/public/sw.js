const CACHE = 'liquid-money-shell-v25';
const SHELL = [
  './',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png',
  './icon.svg',
  './rules/tax-tables.json',
  './rules/release.json',
  './wasm/sql-wasm.wasm',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(SHELL);
      // Pre-cache hashed Vite JS/CSS bundles referenced in index.html so a brand-new install boots 100% offline immediately!
      try {
        const htmlResp = await fetch('./', { cache: 'no-store' });
        if (htmlResp.ok) {
          const html = await htmlResp.text();
          await cache.put('./', new Response(html, { headers: htmlResp.headers }));
          const assetMatches = html.match(/(?:href|src)="(\.\/assets\/[^"]+)"/g) || [];
          const assetUrls = Array.from(
            new Set(
              assetMatches
                .map((m) => m.match(/"([^"]+)"/)?.[1])
                .filter(Boolean)
            )
          );
          if (assetUrls.length > 0) {
            await Promise.allSettled(assetUrls.map((u) => cache.add(u)));
          }
        }
      } catch {
        // Ignore if installing offline
      }
      await self.skipWaiting();
    })()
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
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Only handle same-origin requests; never intercept API calls or external bank/font origins
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Navigation requests (including Share Target ./?shared_text=... & iOS Shortcuts ./?quick_tx=1)
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE).then((c) => c.put('./', clone));
          }
          return res;
        })
        .catch(() => caches.match('./', { ignoreSearch: true }))
    );
    return;
  }

  // Network-first with full offline cache fallback
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then((c) => c.put(req, clone));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
