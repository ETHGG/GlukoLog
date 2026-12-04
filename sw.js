/* GlukoLog · Service Worker · Build 0.9.0
   ----------------------------------------------------------------------------
   · Offline: Beim Installieren landen index.html und JEDE Datei aus ASSETS im
     Cache dieser Build-Kennung. Danach startet die App ohne Netz.
   · Update: Eine neue sw.js (neue Build-Kennung) installiert sich im
     Hintergrund und wartet. Die App zeigt „Neu starten“, sichert einen
     Schnappschuss und schickt dann SKIP_WAITING.
   · Sicherheit: Installiert wird nur, wenn die geladene index.html dieselbe
     Build-Kennung trägt (sonst später erneut versuchen) – so landet nie eine
     halbe oder veraltete App im Cache.
   · Fremde Adressen (Open Food Facts) gehen unverändert ans Netz.
   Nutzerdaten (IndexedDB) fasst diese Datei nicht an.
   ---------------------------------------------------------------------------- */
'use strict';

const BUILD = '0.9.0';
const PREFIX = 'glukolog-';
const CACHE = PREFIX + BUILD;
const SCOPE = self.registration.scope;
const ASSETS = [
  './',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
  'vendor/zxing-browser.min.js',
  'css/theme.css',
  'css/base.css',
  'css/views.css',
  'css/charts.css',
  'css/training.css',
  'css/health.css',
  'css/report.css',
  'css/intro.css',
  'js/theme-boot.js',
  'js/constants.js',
  'js/utils.js',
  'js/storage.js',
  'js/settings.js',
  'js/backup.js',
  'js/glucose.js',
  'js/csv.js',
  'js/charts.js',
  'js/ui.js',
  'js/core.js',
  'js/nutrition.js',
  'js/scanner.js',
  'js/view-food.js',
  'js/training-math.js',
  'js/body-math.js',
  'js/health-math.js',
  'js/view-body.js',
  'js/view-health.js',
  'js/stats-math.js',
  'js/view-stats-more.js',
  'js/view-report.js',
  'js/view-intro.js',
  'js/training-state.js',
  'js/ui-motion.js',
  'js/heatmap.js',
  'js/recap.js',
  'js/view-plan.js',
  'js/view-training.js',
  'js/view-stats-training.js',
  'js/app.js'
];

const buildOf = (text) => {
  const m = /<meta\s+name=["']glukolog-build["']\s+content=["']([^"']+)["']/i.exec(text);
  return m ? m[1] : '';
};

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const res = await fetch(new Request(new URL('./', SCOPE).href, { cache: 'reload' }));
    const text = await res.clone().text();
    if (!res.ok || buildOf(text) !== BUILD || !/<\/html>\s*$/i.test(text)) throw new Error('index.html passt nicht zur Build-Kennung ' + BUILD);
    await cache.put(new URL('./', SCOPE).href, res);
    for (const path of ASSETS.slice(1)) {
      const url = new URL(path, SCOPE).href;
      const r = await fetch(new Request(url, { cache: 'reload' }));
      if (!r.ok) throw new Error('Datei fehlt: ' + path);
      await cache.put(url, r);
    }
    // Beim allerersten Start sofort übernehmen; bei Updates wartet die neue Version auf „Neu starten“
    if (!self.registration.active) await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data && event.data.type === 'GET_BUILD' && event.source) event.source.postMessage({ type: 'BUILD', build: BUILD });
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !req.url.startsWith(SCOPE)) return;   // fremde Adressen unberührt
  if (url.pathname.endsWith('/sw.js')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (req.mode === 'navigate' || url.href.split(/[?#]/)[0] === SCOPE || url.pathname.endsWith('/index.html')) {
      const hit = await cache.match(new URL('./', SCOPE).href);
      if (hit) return hit;
      return fetch(req);
    }
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    return fetch(req);
  })());
});
