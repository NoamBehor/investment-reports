'use strict';
/* דוחות רבעון השקעות — service worker
   עדכונים: ניווט וקבצי האפליקציה (index/logic/manifest) נטענים מהרשת קודם,
   כדי שגרסה חדשה תופיע מיד בפתיחה; בלי רשת נופלים ל-cache.
   גופנים ואייקונים: cache-first עם רענון ברקע.
   נתוני המשתמש ב-IndexedDB ואינם חלק מה-cache, ולכן עדכון גרסה לא מוחק אותם. */
var CACHE_VERSION = 'investment-reports-v9';
var PRECACHE = [
  './',
  'index.html',
  'logic.js',
  'manifest.webmanifest',
  'Heebo-400.ttf',
  'Heebo-600.ttf',
  'Heebo-700.ttf',
  'Heebo-800.ttf',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-512.png',
  'apple-touch-icon.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then(function (cache) { return cache.addAll(PRECACHE); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        return key === CACHE_VERSION ? null : caches.delete(key);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

function putInCache(req, res) {
  if (res && res.ok) {
    var copy = res.clone();
    caches.open(CACHE_VERSION).then(function (cache) { cache.put(req, copy); });
  }
  return res;
}

/* רשת קודם, cache כגיבוי — לעדכונים מיידיים עם עבודה אופליין */
function networkFirst(req, fallbackKey) {
  return fetch(req).then(function (res) {
    return putInCache(req, res);
  }).catch(function () {
    return caches.match(fallbackKey || req, { ignoreSearch: true });
  });
}

/* cache קודם, רענון ברקע — לנכסים שלא משתנים */
function cacheFirst(req, event) {
  return caches.match(req, { ignoreSearch: true }).then(function (cached) {
    var network = fetch(req).then(function (res) { return putInCache(req, res); });
    if (cached) {
      event.waitUntil(network.catch(function () {}));
      return cached;
    }
    return network;
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(req, 'index.html'));
    return;
  }

  if (/\.(ttf|woff2?|png|jpg|jpeg|svg|ico)$/i.test(url.pathname)) {
    event.respondWith(cacheFirst(req, event));
    return;
  }

  /* index.html, logic.js, manifest וכל השאר — רשת קודם */
  event.respondWith(networkFirst(req));
});
