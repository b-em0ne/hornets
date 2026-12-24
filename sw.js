// Service worker for GitHub Pages subpath hosting.
// Strategy: network-first with cache fallback (revalidates HTTP cache), and a
// versioned precache for offline play. Bump CACHE_VERSION when the app shell
// list changes so old caches are deleted on activate.
const CACHE_PREFIX = 'hornets-shell-';
const CACHE_VERSION = 'v5.0.57';
const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`;
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './styles/main.css',
  './src/main.js',
  './src/augments.js',
  './src/audio.js',
  './src/barriers.js',
  './src/bot.js',
  './src/config.js',
  './src/game.js',
  './src/heads.js',
  './src/input.js',
  './src/league.js',
  './src/loop.js',
  './src/maps.js',
  './src/math.js',
  './src/online.js',
  './src/physics.js',
  './src/render.js',
  './src/rng.js',
  './src/state.js',
  './src/touch.js',
  './src/tournament-host.js',
  './src/host-loop.js',
  './src/tournament.js',
  './src/tournament-net.js',
  './src/ui.js',
  './assets/background.png',
  './assets/background-mobile.png',
  './assets/background-mobile-2.jpeg',
  './assets/background-mobile-3.png',
  './assets/background-mobile-4.png',
  './assets/background-mobile-5.png',
  './assets/background-mobile-6.png',
  './assets/background-mobile-7.png',
  './assets/background-mobile-8.png',
  './assets/background-mobile-9.png',
  './assets/background-mobile-10.png',
  './assets/ground.png',
  './assets/ball.png',
  './assets/shoe.png',
  './assets/emojis.jpeg',
  './assets/shoe-injured.png',
  './assets/ice.png',
  './assets/heads/heads.json',
  './assets/heads/metin.png',
  './assets/heads/emre.png',
  './assets/heads/ramazan.png',
  './assets/heads/mucahit.png',
  './assets/heads/caner.png',
  './assets/heads/korkut.png',
  './assets/heads/omer.png',
  './assets/heads/semih.png',
  './assets/heads/abbas.png',
  './assets/heads/behlul.png',
  './assets/heads/huseyin.png',
  './assets/heads/sancak.png',
  './assets/heads/hamit.png',
  './assets/heads/burak.png',
  './assets/heads/gulek.png',
  './assets/barriers/barriers.json',
  './assets/league/teams.json',
  './assets/maps/maps.json',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/apple-touch-icon.png',
  './assets/sounds/touch.wav',
  './assets/sounds/kick.wav',
  './assets/sounds/scoring-goal.wav',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function networkFirst(request, fallbackUrl) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const fresh = await fetch(request, { cache: 'no-cache' });
    if (fresh && fresh.ok && fresh.type === 'basic') {
      cache.put(request, fresh.clone()).catch(() => {});
    }
    return fresh;
  } catch {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    if (fallbackUrl) {
      const fallback = await cache.match(fallbackUrl);
      if (fallback) return fallback;
    }
    return new Response('Offline', { status: 503, statusText: 'Offline' });
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, './index.html'));
    return;
  }
  event.respondWith(networkFirst(request));
});
