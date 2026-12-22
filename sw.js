/* Duel Réflexes — hors ligne.
   Première visite en ligne : la page, le manifest, les icônes, les
   polices et PeerJS sont mis en cache. Ensuite, l'accueil, le Bot,
   le 2 joueurs même écran et la manche décisive marchent sans réseau.
   Le classement (MantleDB) n'est jamais mis en cache. */
"use strict";

var CACHE_PREFIX = "duel-reflexes-";
var CACHE_NAME = CACHE_PREFIX + "3c0443f377da";
var INDEX_URL = new URL("./index.html", self.location.href).href;
var CORE_ASSETS = [
  "./",
  "./index.html",
  "./assets/manifest.webmanifest",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/icon-maskable-512.png",
  "./assets/apple-touch-icon.png",
  "./icon.png",
  "./apple-touch-icon.png"
];
var FONT_CSS_URL = "https://fonts.googleapis.com/css2?family=Archivo:wght@500;700;800;900&family=Bricolage+Grotesque:opsz,wght@12..96,700;12..96,800&display=swap";
var PEERJS_URLS = [
  "https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/peerjs/1.5.4/peerjs.min.js"
];
var CACHEABLE_EXTERNAL_HOSTS = [
  "fonts.googleapis.com",
  "fonts.gstatic.com",
  "unpkg.com",
  "cdnjs.cloudflare.com"
];

function isCacheable(response) {
  return !!response && (response.ok || response.type === "opaque");
}

function putInCache(request, response) {
  if (!isCacheable(response)) return Promise.resolve();
  var copy = response.clone();
  return caches.open(CACHE_NAME).then(function (cache) {
    return cache.put(request, copy);
  }).catch(function () {});
}

function cacheFontFiles(cache) {
  return fetch(FONT_CSS_URL, { mode: "cors", credentials: "omit" })
    .then(function (response) {
      if (!response.ok) throw new Error("font css");
      var copy = response.clone();
      return response.text().then(function (css) {
        var urls = [];
        var re = /url\((https:[^)]+)\)/g;
        var match;
        while ((match = re.exec(css)) !== null) {
          if (urls.indexOf(match[1]) === -1) urls.push(match[1]);
        }
        return cache.put(FONT_CSS_URL, copy).then(function () {
          return Promise.allSettled(urls.map(function (url) {
            return cache.add(url);
          }));
        });
      });
    })
    .catch(function () {
      /* Sans polices en cache, le jeu reste jouable avec les polices système. */
      return cache.add(FONT_CSS_URL).catch(function () {});
    });
}

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(CORE_ASSETS).then(function () {
        return Promise.allSettled(
          [cacheFontFiles(cache)].concat(PEERJS_URLS.map(function (url) {
            return cache.add(url);
          }))
        );
      });
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (names) {
      return Promise.all(names.map(function (name) {
        if (name.indexOf(CACHE_PREFIX) === 0 && name !== CACHE_NAME) {
          return caches.delete(name);
        }
        return Promise.resolve(false);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener("message", function (event) {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

function fetchWithTimeout(request, timeoutMs) {
  if (typeof AbortController === "undefined") return fetch(request);
  var controller = new AbortController();
  var timer = setTimeout(function () { controller.abort(); }, timeoutMs);
  return fetch(request, { signal: controller.signal }).then(function (response) {
    clearTimeout(timer);
    return response;
  }, function (error) {
    clearTimeout(timer);
    throw error;
  });
}

function navigationResponse(request) {
  return fetchWithTimeout(request, 4000).then(function (response) {
    if (response.ok) {
      var copy = response.clone();
      caches.open(CACHE_NAME).then(function (cache) {
        return cache.put(INDEX_URL, copy);
      }).catch(function () {});
    }
    return response;
  }).catch(function () {
    return caches.match(INDEX_URL, { ignoreSearch: true }).then(function (cached) {
      if (cached) return cached;
      return caches.match("./", { ignoreSearch: true });
    });
  });
}

function staleWhileRevalidate(request) {
  return caches.match(request, { ignoreSearch: true }).then(function (cached) {
    var network = fetch(request).then(function (response) {
      putInCache(request, response);
      return response;
    });
    if (cached) {
      network.catch(function () {});
      return cached;
    }
    return network;
  });
}

function cacheFirst(request) {
  return caches.match(request).then(function (cached) {
    if (cached) return cached;
    return fetch(request).then(function (response) {
      putInCache(request, response);
      return response;
    });
  });
}

self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (request.method !== "GET") return;

  var url;
  try { url = new URL(request.url); } catch (e) { return; }

  if (url.origin === self.location.origin) {
    if (/\/sw\.js$/.test(url.pathname)) {
      event.respondWith(fetch(request, { cache: "no-store" }));
      return;
    }
    if (request.mode === "navigate") {
      event.respondWith(navigationResponse(request));
      return;
    }
    event.respondWith(staleWhileRevalidate(request));
    return;
  }

  /* Polices et PeerJS seulement : jamais le classement ni le salon. */
  if (CACHEABLE_EXTERNAL_HOSTS.indexOf(url.hostname) !== -1) {
    event.respondWith(
      url.hostname === "fonts.googleapis.com"
        ? staleWhileRevalidate(request)
        : cacheFirst(request)
    );
  }
});
