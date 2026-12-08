// Offline support for the Exp 5i virtual practical. Pages load from the network when it is there (so updates show up),
// and from this cache when it is not. Student work is saved on the device (localStorage), not here.
const CACHE = 'vp5i-v14';
const FILES = ['./', 'index.html', 'start.html', 'engine.js?v=20261127d', 'Exp5i_Makeup_Student_Packet.pdf', 'logo.png', 'favicon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('vp5i-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
