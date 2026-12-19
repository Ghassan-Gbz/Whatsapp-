/* GBZ Chat service worker: offline app shell, SDK caching, push display, notification clicks.
   Firestore/Auth network traffic is never intercepted (cross-origin requests pass straight through). */
const VERSION = "gbz-v1.0.0";
const SHELL = `${VERSION}-shell`;
const SDK = `${VERSION}-sdk`;

const SHELL_FILES = [
  "./", "./index.html", "./manifest.json", "./firebase-config.js",
  "./css/main.css", "./css/auth.css", "./css/chat.css", "./css/groups.css", "./css/admin.css", "./css/responsive.css",
  "./js/app.js", "./js/firebase.js", "./js/utils.js", "./js/database.js", "./js/auth.js", "./js/usernames.js",
  "./js/users.js", "./js/contacts.js", "./js/chats.js", "./js/messages.js", "./js/groups.js", "./js/statuses.js",
  "./js/communities.js", "./js/channels.js", "./js/notifications.js", "./js/privacy.js", "./js/search.js",
  "./js/moderation.js", "./js/admin.js", "./js/settings.js", "./js/calls.js",
  "./assets/icons/icon-192.png", "./assets/icons/icon-512.png", "./assets/icons/favicon.svg", "./assets/images/logo.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL).then((cache) => Promise.all(SHELL_FILES.map((f) => cache.add(f).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Versioned Firebase SDK modules: cache-first so the app can start offline.
  if (url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/")) {
    event.respondWith(
      caches.open(SDK).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      })
    );
    return;
  }

  if (url.origin !== self.location.origin) return; // Firestore, Auth, FCM: untouched
  if (url.pathname.startsWith("/api/")) return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(SHELL).then((c) => c.put("./index.html", copy)).catch(() => {});
        return res;
      }).catch(() => caches.match("./index.html").then((r) => r || caches.match("./")))
    );
    return;
  }

  // Static assets: stale-while-revalidate.
  event.respondWith(
    caches.open(SHELL).then(async (cache) => {
      const hit = await cache.match(req);
      const net = fetch(req).then((res) => {
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});

// ---- Web push display (payload must be sent by a trusted backend; see README) ----
self.addEventListener("push", (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch (e) {
    payload = { notification: { title: "GBZ Chat", body: event.data ? event.data.text() : "" } };
  }
  const n = payload.notification || {};
  const d = payload.data || {};
  const title = n.title || d.title || "GBZ Chat";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: n.body || d.body || "",
      icon: "./assets/icons/icon-192.png",
      badge: "./assets/icons/icon-192.png",
      tag: d.chatId || "gbz-chat",
      data: { url: d.url || (d.chatId ? `./index.html#/chat/${d.chatId}` : "./index.html#/chats") }
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "./index.html#/chats";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ("focus" in c) {
          c.postMessage({ type: "navigate", url: target });
          return c.focus();
        }
      }
      return self.clients.openWindow(target);
    })
  );
});
