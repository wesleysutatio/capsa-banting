// Keeps a copy of the game so Singleplayer works without internet.
// Always prefers the newest version from the network.
const CACHE = 'capsa-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/ws/')) return;
  const heavy = /\.(mp3|wav|woff2|png)$/.test(url.pathname);
  const key = e.request.mode === 'navigate' ? '/' : url.pathname;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(key);
    if (heavy && hit) return hit;
    try {
      const res = await fetch(e.request);
      if (res.status === 200) cache.put(key, res.clone());
      return res;
    } catch (err) {
      if (hit) return hit;
      throw err;
    }
  })());
});
