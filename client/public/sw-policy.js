/* Styllo service-worker cache policy (classic script, UMD so Node tests can load it).
 *
 * Decides, from a request description alone, whether the service worker may
 * handle/cache it. Everything that is not explicitly allowed is NOT cacheable:
 *   - /api/*            (private, dynamic data)
 *   - non-GET methods
 *   - blob:/data:/chrome-extension: and any non-http(s) URL
 *   - /mirror-models/*  (very large models; the HTTP cache handles them)
 *   - cross-origin requests (fonts CDN, analytics, user-supplied images...)
 *   - uploaded / captured images and anything else not on the allow-list
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.StylloSwPolicy = api;
})(typeof self !== 'undefined' ? self : this, function () {
  var VERSION = 'v2';
  var SHELL_CACHE = 'styllo-shell-' + VERSION;
  var STATIC_CACHE = 'styllo-static-' + VERSION;
  var CACHE_PREFIX = 'styllo-';
  var MAX_STATIC_ENTRIES = 80;

  var STATIC_ASSET_RE = /^\/assets\/[^/]+\.(?:js|css|woff2)$/;
  var ICON_RE = /^\/icons\/[^/]+\.(?:png|svg)$/;
  // /icons/icon.svg is the favicon in index.html: precached so an offline reload doesn't fail on it.
  var SHELL_URLS = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon.svg'];

  function parse(url, origin) {
    try {
      return new URL(url, origin);
    } catch (e) {
      return null;
    }
  }

  function isHttp(u) {
    return u.protocol === 'http:' || u.protocol === 'https:';
  }

  /**
   * True only for paths the SPA router owns (served by index.html). Static HTML
   * such as /sdk/demo-store.html, files with an extension and /sdk/* are not SPA
   * routes: caching them under "/" would replace the app shell with the wrong page.
   */
  function isSpaPath(path) {
    if (path === '/sdk' || path.indexOf('/sdk/') === 0) return false;
    var last = path.slice(path.lastIndexOf('/') + 1);
    return last.indexOf('.') === -1;
  }

  function isDenied(path) {
    return (
      path === '/api' ||
      path.indexOf('/api/') === 0 ||
      path === '/mirror-models' ||
      path.indexOf('/mirror-models/') === 0 ||
      path === '/sw.js' ||
      path === '/sw-policy.js'
    );
  }

  /**
   * @param {{url:string, method?:string, mode?:string}} req
   * @param {string} origin  the service worker's own origin
   * @returns {'navigate'|'static'|'asset'|null}
   *   'navigate' - SPA HTML navigation (not /sdk/* or file URLs): network-first, offline fallback to the cached shell
   *   'asset'    - hashed build asset: cache-first (content hash makes it immutable)
   *   'static'   - icons / manifest: stale-while-revalidate
   *   null       - never touch (let the browser handle it)
   */
  function classify(req, origin) {
    if (!req || typeof req.url !== 'string') return null;
    if ((req.method || 'GET').toUpperCase() !== 'GET') return null;
    var u = parse(req.url, origin);
    var o = parse(origin);
    if (!u || !o || !isHttp(u) || u.origin !== o.origin) return null;
    var path = u.pathname;
    if (isDenied(path)) return null;
    if (req.mode === 'navigate') return isSpaPath(path) ? 'navigate' : null;
    if (STATIC_ASSET_RE.test(path)) return 'asset';
    if (path === '/manifest.webmanifest' || ICON_RE.test(path)) return 'static';
    return null;
  }

  function isCacheable(req, origin) {
    return classify(req, origin) !== null;
  }

  /** Same-origin /assets/... URLs referenced by an HTML document, for precaching. */
  function extractAssetUrls(html, origin) {
    var out = [];
    var re = /(?:src|href)=["']([^"']+)["']/g;
    var m;
    while ((m = re.exec(String(html || '')))) {
      var u = parse(m[1], origin);
      if (u && u.origin === parse(origin).origin && STATIC_ASSET_RE.test(u.pathname)) {
        if (out.indexOf(u.pathname) === -1) out.push(u.pathname);
      }
    }
    return out;
  }

  /**
   * Hashed build assets (as pathnames) among URLs a page reports it already loaded. Used to warm the
   * static cache for lazy route chunks fetched BEFORE the worker took control on the first visit.
   */
  function filterAssetUrls(urls, origin, max) {
    var out = [];
    var list = Array.isArray(urls) ? urls : [];
    for (var i = 0; i < list.length && out.length < (max || 80); i++) {
      if (typeof list[i] !== 'string') continue;
      if (classify({ url: list[i], method: 'GET' }, origin) !== 'asset') continue;
      var path = parse(list[i], origin).pathname;
      if (out.indexOf(path) === -1) out.push(path);
    }
    return out;
  }

  /** Cache names this version owns; every other "styllo-*" cache is stale. */
  function staleCacheNames(names) {
    return names.filter(function (n) {
      return n.indexOf(CACHE_PREFIX) === 0 && n !== SHELL_CACHE && n !== STATIC_CACHE;
    });
  }

  return {
    VERSION: VERSION,
    SHELL_CACHE: SHELL_CACHE,
    STATIC_CACHE: STATIC_CACHE,
    SHELL_URLS: SHELL_URLS,
    MAX_STATIC_ENTRIES: MAX_STATIC_ENTRIES,
    classify: classify,
    isSpaPath: isSpaPath,
    isCacheable: isCacheable,
    extractAssetUrls: extractAssetUrls,
    filterAssetUrls: filterAssetUrls,
    staleCacheNames: staleCacheNames,
  };
});
