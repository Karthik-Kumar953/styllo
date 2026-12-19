/* Styllo service worker. Caches ONLY the app shell and hashed build assets.
 * Policy lives in sw-policy.js (shared with the Node tests). */
importScripts('/sw-policy.js');

var P = self.StylloSwPolicy;
var ORIGIN = self.location.origin;

function trim(cacheName, max) {
  return caches.open(cacheName).then(function (cache) {
    return cache.keys().then(function (keys) {
      var extra = keys.length - max;
      if (extra <= 0) return null;
      return Promise.all(keys.slice(0, extra).map(function (k) { return cache.delete(k); }));
    });
  });
}

function precache() {
  return Promise.all([caches.open(P.SHELL_CACHE), caches.open(P.STATIC_CACHE)]).then(function (c) {
    var shell = c[0];
    var statics = c[1];
    // Individual failures must not abort installation.
    var ok = function () {};
    var jobs = P.SHELL_URLS.filter(function (u) { return u !== '/'; }).map(function (u) {
      return shell.add(new Request(u, { cache: 'reload' })).catch(ok);
    });
    jobs.push(
      fetch('/', { cache: 'reload' }).then(function (res) {
        if (!res.ok) return null;
        var copy = res.clone();
        return res.text().then(function (html) {
          var urls = P.extractAssetUrls(html, ORIGIN);
          return Promise.all([
            shell.put('/', copy),
            Promise.all(urls.map(function (u) { return statics.add(u).catch(ok); })),
          ]);
        });
      }).catch(ok)
    );
    return Promise.all(jobs);
  });
}

self.addEventListener('install', function (event) {
  // No skipWaiting here: a new version waits until the page asks (update prompt),
  // so a running session never swaps assets underneath the user.
  event.waitUntil(precache());
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (names) {
        return Promise.all(P.staleCacheNames(names).map(function (n) { return caches.delete(n); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (event) {
  var data = event.data;
  if (!data) return;
  if (data.type === 'SKIP_WAITING') self.skipWaiting();
  if (data.type === 'CACHE_ASSETS') {
    // First visit: lazy route chunks loaded before this worker took control were never seen by the
    // fetch handler. The page lists them; only same-origin hashed /assets/ files are accepted.
    var paths = P.filterAssetUrls(data.urls, ORIGIN, P.MAX_STATIC_ENTRIES);
    event.waitUntil(
      caches.open(P.STATIC_CACHE).then(function (cache) {
        return Promise.all(paths.map(function (u) {
          return cache.match(u).then(function (hit) { return hit ? null : cache.add(u).catch(function () {}); });
        }));
      })
    );
  }
});

function networkFirstNavigation(request) {
  return fetch(request).then(function (res) {
    var type = res.headers.get('content-type') || '';
    // Only the SPA shell is stored under "/": classify() already limits this to SPA
    // routes; the basic-type and no-redirect checks keep foreign/redirected HTML out.
    if (res.ok && res.type === 'basic' && !res.redirected && type.indexOf('text/html') !== -1) {
      var copy = res.clone();
      caches.open(P.SHELL_CACHE).then(function (c) { return c.put('/', copy); }).catch(function () {});
    }
    return res;
  }).catch(function () {
    return caches.open(P.SHELL_CACHE).then(function (c) { return c.match('/'); }).then(function (cached) {
      return cached || Response.error();
    });
  });
}

function cacheFirst(request) {
  return caches.open(P.STATIC_CACHE).then(function (cache) {
    return cache.match(request).then(function (hit) {
      if (hit) return hit;
      return fetch(request).then(function (res) {
        if (res.ok && res.type === 'basic') {
          cache.put(request, res.clone()).then(function () { return trim(P.STATIC_CACHE, P.MAX_STATIC_ENTRIES); }).catch(function () {});
        }
        return res;
      });
    });
  });
}

function staleWhileRevalidate(request) {
  return caches.open(P.SHELL_CACHE).then(function (cache) {
    return cache.match(request).then(function (hit) {
      var refresh = fetch(request).then(function (res) {
        if (res.ok && res.type === 'basic') cache.put(request, res.clone());
        return res;
      });
      if (hit) { refresh.catch(function () {}); return hit; }
      return refresh;
    });
  });
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  var kind = P.classify({ url: request.url, method: request.method, mode: request.mode }, ORIGIN);
  if (!kind) return; // not ours: the browser handles it normally
  if (kind === 'navigate') event.respondWith(networkFirstNavigation(request));
  else if (kind === 'asset') event.respondWith(cacheFirst(request));
  else event.respondWith(staleWhileRevalidate(request));
});
