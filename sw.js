/* sw.js — يخلي التطبيق يشتغل من غير إنترنت بعد أول فتحة */
var VERSION = 'makhazen-v1';
var SHELL = [
  './',
  './index.html',
  './app.css',
  './db.js',
  './parser.js',
  './read.js',
  './app.js',
  './manifest.webmanifest',
  './icon.svg',
  './maskable.svg'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(VERSION).then(function (c) {
      return Promise.all(SHELL.map(function (u) {
        return c.add(new Request(u, { cache: 'reload' })).catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);

  // ملفات المكتبات (pdf.js / tesseract / xlsx) — كاش أول مرة وبعدها من الكاش
  if (url.origin !== location.origin) {
    e.respondWith(
      caches.match(req).then(function (hit) {
        if (hit) return hit;
        return fetch(req).then(function (res) {
          var copy = res.clone();
          caches.open(VERSION).then(function (c) { c.put(req, copy).catch(function () {}); });
          return res;
        }).catch(function () { return caches.match(req); });
      })
    );
    return;
  }

  // صفحات التطبيق — من الشبكة الأول وبعدها الكاش
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(VERSION).then(function (c) { c.put(req, copy).catch(function () {}); });
        return res;
      }).catch(function () { return caches.match(req).then(function (h) { return h || caches.match('./index.html'); }); })
    );
    return;
  }

  // باقي الملفات
  e.respondWith(
    caches.match(req).then(function (hit) {
      return hit || fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(VERSION).then(function (c) { c.put(req, copy).catch(function () {}); });
        return res;
      });
    })
  );
});
