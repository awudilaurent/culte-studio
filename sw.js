// Service worker : l'appli fonctionne même avec une connexion faible.
// Les autres applis de la même adresse ont leurs propres caches : ne jamais y toucher.
// Stratégie « réseau d'abord » pour récupérer les mises à jour, cache en secours.
const CACHE = 'culte-studio-v6';
const SHELL = [
  './', 'index.html', 'style.css', 'app.js', 'music.js', 'themes.js', 'montage.js', 'manifest.webmanifest',
  'lib/mediabunny.min.mjs', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('culte-studio-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))),
  );
});
