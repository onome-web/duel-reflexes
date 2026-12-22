/* Duel Réflexes — fonctionnement hors ligne.
   À publier à côté de index.html (même dossier), avec le dossier assets/.
   Après une première visite en ligne, la page, le manifest, les icônes,
   les polices Google et PeerJS sont gardés en cache : l'accueil, le Bot,
   le 2 joueurs même écran et la manche décisive marchent sans connexion.
   Le classement et les salons en ligne restent en réseau uniquement. */
"use strict";

var VERSION = "2026-12-22-lite-matchmaking-1";
var CACHE_PREFIX = "duel-reflexes-";
var STATIC_CACHE = CACHE_PREFIX + "static-" + VERSION;
var RUNTIME_CACHE = CACHE_PREFIX + "runtime-" + VERSION;
var CURRENT_CACHES = [STATIC_CACHE, RUNTIME_CACHE];

var FONT_CSS_URL = "https://fonts.googleapis.com/css2?family=Archivo:wght@700;800;900&family=Bricolage+Grotesque:opsz,wght@12..96,800&display=swap";
var PEERJS_URLS = [
  "https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/peerjs/1.5.4/peerjs.min.js",
  "https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js"
];

/* Ressources du site lui-même. index.html est indispensable : si elle
   ne peut pas être mise en cache, l'installation échoue et l'ancienne
   version continue de servir le jeu hors ligne. */
var CORE_ASSETS = [
  "./",
  "./index.html",
  "./assets/manifest.webmanifest",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/icon-maskable-512.png",
  "./assets/apple-touch-icon.png"
];

function scopeUrl(path) {
  return new URL(path, self.registration.scope).href;
}

function isCacheable(response) {
  return response && (response.ok || response.type === "opaque") && response.status !== 206;
}

/* Une réponse redirigée stockée telle quelle peut être refusée par le
   navigateur quand on la ressert pour une navigation : on la reconstruit. */
function cacheResponse(cache, key, response) {
  if (!isCacheable(response)) return Promise.resolve(false);
  if (!response.redirected) {
    return cache.put(key, response.clone()).then(function () { return true; });
  }
  return response.clone().blob().then(function (body) {
    var headers = new Headers(response.headers);
    headers.delete("content-encoding");
    headers.delete("content-length");
    return cache.put(key, new Response(body, {
      status: 200,
      statusText: "OK",
      headers: headers
    }));
  }).then(function () { return true; });
}

function fetchAndCache(cache, url, options) {
  var opts = options || {};
  opts.cache = "reload";
  return fetch(url, opts).then(function (response) {
    return cacheResponse(cache, url, response);
  });
}

/* Les fichiers de police sont listés dans la feuille Google Fonts :
   on les met en cache dès l'installation, pas seulement quand le
   navigateur les demandera (la première visite n'est pas encore
   contrôlée par le service worker). */
function cacheFontFiles(cache, cssResponse) {
  if (!cssResponse || !cssResponse.ok) return Promise.resolve();
  return cssResponse.clone().text().then(function (css) {
    var urls = [];
    var match;
    var pattern = /url\((https:[^)]+)\)/g;
    while ((match = pattern.exec(css)) !== null) {
      var url = match[1].replace(/["']/g, "");
      if (urls.indexOf(url) === -1) urls.push(url);
    }
    return Promise.allSettled(urls.map(function (url) {
      return fetchAndCache(cache, url, { mode: "cors", credentials: "omit" });
    }));
  }).catch(function () { /* polices facultatives : le jeu marche sans */ });
}

function precacheFonts(cache) {
  return fetch(FONT_CSS_URL, { mode: "cors", credentials: "omit", cache: "reload" })
    .then(function (response) {
      return Promise.all([
        cacheResponse(cache, FONT_CSS_URL, response),
        cacheFontFiles(cache, response)
      ]);
    })
    .catch(function () { /* hors ligne ou Google injoignable : on réessaiera au runtime */ });
}

self.addEventListener("install", function (event) {
  event.waitUntil(
    Promise.all([caches.open(STATIC_CACHE), caches.open(RUNTIME_CACHE)])
      .then(function (opened) {
        var cache = opened[0], runtimeCache = opened[1];
        var indexUrl = scopeUrl("./index.html");
        return fetchAndCache(cache, indexUrl).then(function (stored) {
          if (!stored) throw new Error("index.html introuvable, installation reportée");
          var jobs = CORE_ASSETS
            .map(scopeUrl)
            .filter(function (url) { return url !== indexUrl; })
            .map(function (url) { return fetchAndCache(cache, url); });
          /* polices et PeerJS vivent dans le cache runtime, là où
             le gestionnaire fetch les relit ensuite */
          jobs.push(precacheFonts(runtimeCache));
          PEERJS_URLS.forEach(function (url) {
            jobs.push(fetchAndCache(runtimeCache, url, { mode: "cors", credentials: "omit" }));
          });
          return Promise.allSettled(jobs);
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
        var ours = name.indexOf(CACHE_PREFIX) === 0;
        if (ours && CURRENT_CACHES.indexOf(name) === -1) return caches.delete(name);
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

/* Navigation : réseau d'abord (toujours la dernière version en ligne),
   cache en secours sans connexion. Le lien d'invitation ?salon=CODE
   retombe donc sur la page en cache. */
function handleNavigation(event) {
  var indexUrl = scopeUrl("./index.html");
  return fetch(event.request).then(function (response) {
    if (response && response.ok) {
      event.waitUntil(
        caches.open(STATIC_CACHE).then(function (cache) {
          return cacheResponse(cache, indexUrl, response);
        }).catch(function () {})
      );
      return response;
    }
    return caches.match(indexUrl, { ignoreSearch: true }).then(function (cached) {
      return cached || response;
    });
  }).catch(function () {
    return caches.match(indexUrl, { ignoreSearch: true }).then(function (cached) {
      if (cached) return cached;
      return caches.match(scopeUrl("./"), { ignoreSearch: true });
    }).then(function (cached) {
      if (cached) return cached;
      return new Response(
        "<!doctype html><html lang=\"fr\"><meta charset=\"utf-8\">" +
        "<title>Duel Réflexes</title><p>Pas de connexion. Ouvre Duel Réflexes " +
        "une première fois avec Internet pour pouvoir y jouer hors ligne.</p>",
        { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
      );
    });
  });
}

/* Fichiers du site (manifest, icônes) : cache d'abord pour aller vite
   et marcher hors ligne, mise à jour en arrière-plan quand il y a du réseau. */
function staleWhileRevalidate(event, cacheName) {
  return caches.open(cacheName).then(function (cache) {
    return cache.match(event.request, { ignoreSearch: true }).then(function (cached) {
      var network = fetch(event.request).then(function (response) {
        return cacheResponse(cache, event.request.url, response).then(function () {
          return response;
        });
      });
      if (cached) {
        event.waitUntil(network.catch(function () {}));
        return cached;
      }
      return network;
    });
  });
}

/* Polices et PeerJS : adresses versionnées, cache d'abord. La feuille
   Google Fonts est rafraîchie en arrière-plan et ses fichiers de police
   sont (re)mis en cache au passage. */
function handleFontCss(event) {
  return caches.open(RUNTIME_CACHE).then(function (cache) {
    return cache.match(FONT_CSS_URL).then(function (cached) {
      var network = fetch(event.request).then(function (response) {
        var jobs = [cacheResponse(cache, FONT_CSS_URL, response)];
        if (response && response.ok) jobs.push(cacheFontFiles(cache, response));
        return Promise.allSettled(jobs).then(function () { return response; });
      });
      if (cached) {
        event.waitUntil(network.catch(function () {}));
        return cached;
      }
      return network.catch(function () {
        /* Sans la feuille de polices, le jeu utilise les polices système. */
        return new Response("", {
          status: 200,
          headers: { "Content-Type": "text/css; charset=utf-8" }
        });
      });
    });
  });
}

function cacheFirst(event) {
  return caches.open(RUNTIME_CACHE).then(function (cache) {
    return cache.match(event.request.url).then(function (cached) {
      if (cached) return cached;
      return fetch(event.request).then(function (response) {
        return cacheResponse(cache, event.request.url, response).then(function () {
          return response;
        });
      });
    });
  });
}

self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (request.method !== "GET") return; /* classement : jamais en cache */
  if (request.headers.has("range")) return;

  var url;
  try { url = new URL(request.url); } catch (e) { return; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(event));
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(staleWhileRevalidate(event, STATIC_CACHE));
    return;
  }

  if (url.href === FONT_CSS_URL || url.hostname === "fonts.googleapis.com") {
    event.respondWith(handleFontCss(event));
    return;
  }

  if (url.hostname === "fonts.gstatic.com" || PEERJS_URLS.indexOf(url.href) !== -1) {
    event.respondWith(cacheFirst(event));
    return;
  }

  /* Tout le reste (classement MantleDB, signalisation PeerJS…) :
     réseau uniquement, pour ne jamais afficher de données périmées. */
});
