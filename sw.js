/* Запасной режим при плохой связи.
   Страница, скрипты и список мест: сначала сеть (чтобы обновления приходили сразу),
   при неудаче сохранённая копия. Фото, шрифты и библиотека карты: сначала сохранённая копия. */
var SHELL = 'sp-shell-v1', IMG = 'sp-img-v1';
var CORE = ['./', 'index.html', 'css/style.css', 'js/coords.js', 'js/store.js', 'js/app.js', 'data/shanghai.json',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'img/icon.svg', 'manifest.json'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(SHELL).then(function (c) { return c.addAll(CORE); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // плитки карты не трогаем
  var stat = /\/(img|fonts|vendor)\//.test(url.pathname);
  if (stat) {
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(function (hit) {
      return hit || fetch(e.request).then(function (r) {
        if (r.ok) { var copy = r.clone(); caches.open(/\/img\//.test(url.pathname) ? IMG : SHELL).then(function (c) { c.put(e.request, copy); }); }
        return r;
      });
    }));
    return;
  }
  e.respondWith(fetch(e.request).then(function (r) {
    if (r.ok) { var copy = r.clone(); caches.open(SHELL).then(function (c) { c.put(e.request, copy); }); }
    return r;
  }).catch(function () {
    return caches.match(e.request, { ignoreSearch: true }).then(function (hit) { return hit || caches.match('index.html'); });
  }));
});
