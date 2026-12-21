/*
 * Service worker do Caderninho: guarda o app no aparelho para funcionar sem internet.
 *
 * VERSION é trocada automaticamente pelo deploy (GitHub Actions) a cada publicação.
 * Quando a versão muda, o app mostra "Nova versão disponível — Atualizar".
 * Sem o carimbo (rodando local, por exemplo), usa "rede primeiro" para nunca ficar desatualizado.
 */
var VERSION = "2ed590d0092a";
var CACHE = "caderninho-" + VERSION;
var DEV = VERSION.indexOf("__") === 0;
var ASSETS = [
  "./",
  "index.html",
  "css/app.css",
  "js/app.js",
  "js/seed.js",
  "js/catalogo.js",
  "dados/catalogo.json",
  "manifest.webmanifest",
  "fonts/fraunces-latin.woff2",
  "fonts/karla-latin.woff2",
  "icons/icon.svg",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon.png"
];

self.addEventListener("install", function(event){
  event.waitUntil(
    caches.open(CACHE).then(function(cache){
      return cache.addAll(ASSETS.map(function(u){ return new Request(u, {cache:"reload"}); }));
    })
  );
});

self.addEventListener("activate", function(event){
  event.waitUntil(
    caches.keys().then(function(keys){
      return Promise.all(keys.filter(function(k){ return k.indexOf("caderninho-") === 0 && k !== CACHE; })
        .map(function(k){ return caches.delete(k); }));
    }).then(function(){ return self.clients.claim(); })
  );
});

self.addEventListener("message", function(event){
  if(event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

function guardar(req, res){
  if(res && res.ok && res.type === "basic"){
    var copia = res.clone();
    caches.open(CACHE).then(function(c){ c.put(req, copia); });
  }
  return res;
}

self.addEventListener("fetch", function(event){
  var req = event.request;
  if(req.method !== "GET") return;
  var url = new URL(req.url);
  if(url.origin !== self.location.origin) return;
  // "?rede": o gerador de atualização precisa do catálogo publicado agora, direto da internet
  if(url.searchParams.has("rede")) return;

  var scopePath = new URL(self.registration.scope).pathname;
  var ehPaginaDoApp = req.mode === "navigate" && (url.pathname === scopePath || url.pathname === scopePath + "index.html");
  var chave = ehPaginaDoApp ? "index.html" : req;

  if(DEV){
    // Rede primeiro; sem internet, usa o que está guardado
    event.respondWith(
      fetch(req).then(function(res){ return guardar(chave, res); })
        .catch(function(){ return caches.match(chave, {ignoreSearch:true}); })
    );
    return;
  }

  // Produção: responde na hora com o que está guardado (rápido e funciona offline)
  event.respondWith(
    caches.match(chave, {ignoreSearch:true}).then(function(cached){
      return cached || fetch(req).then(function(res){ return guardar(chave, res); });
    })
  );
});
