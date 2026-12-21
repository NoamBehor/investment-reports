'use strict';
/* דוחות רבעון השקעות — service worker
   Precache מלא של קבצי האפליקציה לעבודה אופליין.
   נתוני המשתמש ב-IndexedDB ואינם חלק מה-cache, ולכן עדכון גרסה לא מוחק אותם. */
var CACHE_VERSION = 'investment-reports-v2';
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

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      caches.match('index.html').then(function (cached) {
        return cached || fetch(req);
      })
    );
    return;
  }

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function (cached) {
      if (cached) return cached;
      return fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE_VERSION).then(function (cache) { cache.put(req, copy); });
        }
        return res;
      });
    })
  );
});
