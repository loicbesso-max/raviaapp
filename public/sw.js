/* Ravia service worker v66.5 — installable + offline shell + rappels. API calls are never intercepted. */
const CACHE = "ravia-v66-5";
const NOTIFY_CACHE = "ravia-notify";   // rappels préparés par l'appli (gardés entre les versions)
const NOTIFY_URL = "./__ravia-notify.json";
const ASSETS = ["./", "./index.html", "./manifest.json", "./icon-192.png", "./icon-512.png", "./icon-maskable.png",
  "./html5-qrcode.min.js", "./boco-repas.png", "./boco-soir.png", "./badge-ravia.png",
  "./modules/pantry-predict.js", "./modules/motion-boco.js", "./modules/ai-agent.js",
  "./modules/social-chat.js", "./modules/cook-mode.js", "./modules/superapp-init.js"];

function fetchWithTimeout(req, ms) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  return fetch(req, {signal: ac.signal}).finally(() => clearTimeout(t));
}

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.allSettled(ASSETS.map(u => c.add(u)))));
});
self.addEventListener("message", e => {
  if (e.data && e.data.type === "SKIP_WAITING") self.skipWaiting();
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== NOTIFY_CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const staticCdn = /fonts\.googleapis\.com$|fonts\.gstatic\.com$/.test(url.hostname);
  // APIs (Open Food Facts, OpenRouter, images…) go straight to the network: the page handles their errors itself.
  if (!sameOrigin && !staticCdn) return;
  // Fonctions Netlify de Ravia (IA, signalements) : toujours le réseau, jamais le cache.
  if (sameOrigin && (url.pathname.startsWith("/api/") || url.pathname.startsWith("/.netlify/"))) return;

  if (sameOrigin && (req.mode === "navigate" || url.pathname.endsWith("/") || url.pathname.endsWith(".html"))) {
    // network-first with 2.5 s timeout so lie-fi / slow mobile networks fall back quickly to cache
    e.respondWith(fetchWithTimeout(req, 2500).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {}); }
      return res;
    }).catch(() => caches.match(req, {ignoreSearch: true}).then(h => h || caches.match("./index.html", {ignoreSearch: true}))));
    return;
  }
  e.respondWith(caches.match(req, {ignoreSearch: true}).then(hit => hit || fetch(req).then(res => {
    if (res.ok || res.type === "opaque") { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {}); }
    return res;
  }).catch(() => new Response("", {status: 504}))));
});

// ——— Rappels hors de l'appli ———
// Le serveur envoie une notification vide à l'heure prévue. On affiche le rappel que l'appli a préparé
// (texte choisi sur le téléphone), seulement s'il est toujours d'actualité et pas déjà montré.
async function readNotify() {
  try {
    const c = await caches.open(NOTIFY_CACHE);
    const r = await c.match(NOTIFY_URL);
    return r ? await r.json() : null;
  } catch (_) { return null; }
}
async function writeNotify(data) {
  try {
    const c = await caches.open(NOTIFY_CACHE);
    await c.put(NOTIFY_URL, new Response(JSON.stringify(data), { headers: { "content-type": "application/json" } }));
  } catch (_) {}
}
async function showDueReminder() {
  const data = await readNotify();
  if (!data || !data.enabled || !Array.isArray(data.plan)) return;
  const now = Date.now(), shown = Array.isArray(data.shown) ? data.shown : [];
  const due = data.plan.filter(x => x && typeof x.at === "number" && x.at <= now + 10 * 60000 && x.at > now - 25 * 60000
    && !shown.includes(x.at)).sort((a, b) => b.at - a.at)[0];
  if (!due) return;
  data.shown = [...shown, due.at].slice(-20);
  await writeNotify(data);
  await self.registration.showNotification(String(due.title || "Ravia").slice(0, 80), {
    body: String(due.body || "").slice(0, 160),
    // v64.5 : petit logo Ravia (monochrome, en haut à gauche) + Boc'o en grande icône à droite.
    icon: due.type === "day" ? "./boco-soir.png" : "./boco-repas.png",
    badge: "./badge-ravia.png",
    tag: "ravia-" + (due.type || "rappel"),
    data: { url: "./?rappel=" + encodeURIComponent(due.type || "") + (due.meal ? "&repas=" + encodeURIComponent(due.meal) : "") }
  });
}
self.addEventListener("push", e => { e.waitUntil(showDueReminder()); });
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "./", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    const open = list.find(c => c.url.startsWith(self.registration.scope));
    if (open) {
      // v64.4 : l'appli déjà ouverte reçoit le rappel et ouvre directement la bonne saisie.
      const q = new URL(url).searchParams;
      try { open.postMessage({ type: "ravia-rappel", kind: q.get("rappel") || "", meal: q.get("repas") || "" }); } catch (_) {}
      return open.focus();
    }
    return self.clients.openWindow(url);
  }));
});
