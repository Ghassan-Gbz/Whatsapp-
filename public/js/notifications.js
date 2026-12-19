// Notifications.
//  1. In-app (Firestore listeners): messages, mentions, reactions, group events, owner announcements.
//  2. Local OS notifications while the app is open/backgrounded and a listener is alive.
//  3. FCM web-push registration (token stored in users/{uid}/pushTokens/{tokenId}).
// SENDING a push to another device requires a trusted backend (Cloud Functions / server with FCM
// service credentials). That is NOT available on the Spark plan, so no client-side sending is done.
// See README "Push delivery limitation".
import {
  db, collection, doc, query, orderBy, limit, where, onSnapshot, addDoc, setDoc, deleteDoc, getDocs, updateDoc,
  serverTimestamp, writeBatch
} from "./firebase.js";
import { loadMessaging } from "./firebase.js";
import { VAPID_KEY } from "../firebase-config.js";
import { state, me, emit, on, chatPref } from "./database.js";
import { esc, icon, toast, tsMs, fmtListTime, delegate, emptyState, handleError, AppError, sha256Hex, ls, busy } from "./utils.js";

export const notifState = { items: [], announcements: [], loaded: false };

export async function notifyUser(toUid, { type, text, chatId = "" }) {
  if (!toUid || toUid === me() || !state.profile) return;
  await addDoc(collection(db, "users", toUid, "notifications"), {
    type, fromId: me(), fromName: String(state.profile.name).slice(0, 60), text: String(text).slice(0, 300), chatId,
    createdAt: serverTimestamp(), read: false
  });
}

export function osNotify(title, body, url) {
  if (!("Notification" in window) || Notification.permission !== "granted" || !document.hidden) return;
  navigator.serviceWorker?.ready.then((reg) => reg.showNotification(title, { body, icon: "./assets/icons/icon-192.png", badge: "./assets/icons/icon-192.png", tag: url, data: { url } })).catch(() => {});
}

export function notifyIncoming(chat) {
  const pref = chatPref(chat.id); const n = state.priv.notif;
  if (pref.muted) return;
  const grp = chat.type === "group";
  if ((grp && n.groups === false) || (!grp && n.messages === false)) return;
  const viewing = location.hash.startsWith(`#/chat/${chat.id}`) && !document.hidden;
  if (viewing) return;
  const m = chat.lastMessage; const who = m.senderName || "New message";
  const body = n.preview === false ? "New message" : m.type === "image" ? "📷 Photo" : m.text;
  const title = grp ? chat.name : who;
  toast(`${title}: ${body}`.slice(0, 120), "info", 3500);
  osNotify(title, grp ? `${who}: ${body}` : body, `./index.html#/chat/${chat.id}`);
}

export function startNotifications(listeners) {
  let initial = true;
  const q = query(collection(db, "users", me(), "notifications"), orderBy("createdAt", "desc"), limit(40));
  listeners.add(onSnapshot(q, (snap) => {
    notifState.items = snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }), ms: tsMs(d.data({ serverTimestamps: "estimate" }).createdAt) }));
    if (!initial) {
      snap.docChanges().filter((c) => c.type === "added" && !c.doc.metadata.hasPendingWrites).forEach((c) => {
        const x = c.doc.data(); const n = state.priv.notif;
        if ((x.type === "reaction" && n.reactions === false) || (x.type === "mention" && n.mentions === false) || (/group/.test(x.type) && n.groups === false)) return;
        if (chatPref(x.chatId).muted) return;
        toast(x.text, "info", 3800); osNotify(x.fromName || "GBZ Chat", x.text, x.chatId ? `./index.html#/chat/${x.chatId}` : "./index.html#/notifications");
      });
    }
    initial = false; notifState.loaded = true; emit("notifs");
  }, (e) => console.warn("notifications listener", e)));

  // Owner announcements (app_config docs with kind == "announcement")
  let first = true;
  const aq = query(collection(db, "app_config"), where("kind", "==", "announcement"), limit(20));
  listeners.add(onSnapshot(aq, (snap) => {
    notifState.announcements = snap.docs.map((d) => ({ id: d.id, ...d.data(), ms: tsMs(d.data().createdAt) })).sort((a, b) => b.ms - a.ms);
    const seen = ls.get("gbz.annSeen", []);
    if (!first) snap.docChanges().filter((c) => c.type === "added" && !seen.includes(c.doc.id)).forEach((c) => toast(`📢 ${c.doc.data().title}`, "info", 5000));
    first = false; emit("notifs");
  }, (e) => console.warn("announcements listener", e)));
}
export const unreadNotifCount = () => {
  const seen = ls.get("gbz.annSeen", []);
  return notifState.items.filter((n) => !n.read).length + notifState.announcements.filter((a) => !seen.includes(a.id)).length;
};

export function mountNotifications(container) {
  const draw = () => {
    const seen = ls.get("gbz.annSeen", []);
    const anns = notifState.announcements.map((a) => `<div class="row notif ${seen.includes(a.id) ? "" : "unread"}"><span class="round-ic">${icon("megaphone", 20)}</span><div class="row-main"><div class="row-title">${esc(a.title)}</div><div class="row-sub wrap">${esc(a.body || "")}</div><small class="muted">Official announcement · ${fmtListTime(a.ms)}</small></div></div>`).join("");
    const items = notifState.items.map((n) => `<button class="row notif ${n.read ? "" : "unread"}" data-action="open" data-id="${esc(n.id)}" data-chat="${esc(n.chatId || "")}"><span class="round-ic">${icon(n.type === "reaction" ? "smile" : n.type === "mention" ? "user" : "bell", 20)}</span><div class="row-main"><div class="row-title">${esc(n.fromName)}</div><div class="row-sub wrap">${esc(n.text)}</div></div><small class="muted">${fmtListTime(n.ms)}</small></button>`).join("");
    container.querySelector("#nbody").innerHTML = (anns || items) ? anns + items : emptyState("bell", "No notifications", "Mentions, reactions, group events and official announcements appear here.");
  };
  container.innerHTML = `<div class="page"><header class="topbar"><button class="icon-btn" data-action="back">${icon("back")}</button><h1>Notifications</h1><button class="btn small ghost" data-action="readall">Mark all read</button></header><div class="page-body" id="nbody"></div></div>`;
  draw();
  const off1 = on("notifs", draw);
  const off2 = delegate(container, {
    back: () => history.back(),
    open: async (b) => { updateDoc(doc(db, "users", me(), "notifications", b.dataset.id), { read: true }).catch(() => {}); if (b.dataset.chat) location.hash = `#/chat/${b.dataset.chat}`; },
    readall: async () => {
      ls.set("gbz.annSeen", notifState.announcements.map((a) => a.id));
      const unread = notifState.items.filter((n) => !n.read); const b = writeBatch(db);
      unread.forEach((n) => b.update(doc(db, "users", me(), "notifications", n.id), { read: true }));
      if (unread.length) await b.commit(); emit("notifs"); draw();
    }
  });
  return () => { off1(); off2(); };
}

// ---------------- FCM web push ----------------
export const pushSupported = () => "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;
export const pushEnabledHere = () => ls.get("gbz.push", false) && "Notification" in window && Notification.permission === "granted";

async function registerToken() {
  const m = await loadMessaging();
  if (!m) throw new AppError("Push messaging isn't supported in this browser or WebView.");
  const reg = await navigator.serviceWorker.ready;
  const token = await m.mod.getToken(m.messaging, { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
  if (!token) throw new AppError("Could not obtain a push token.");
  const tid = await sha256Hex(token);
  const old = ls.get("gbz.pushTokenId", null);
  await setDoc(doc(db, "users", me(), "pushTokens", tid), { token, ua: navigator.userAgent.slice(0, 150), createdAt: serverTimestamp(), updatedAt: serverTimestamp(), enabled: true });
  if (old && old !== tid) await deleteDoc(doc(db, "users", me(), "pushTokens", old)).catch(() => {});
  ls.set("gbz.pushTokenId", tid);
  if (!registerToken.bound) { registerToken.bound = true; m.mod.onMessage(m.messaging, (p) => { const n = p.notification || {}; toast(`${n.title || "GBZ Chat"}: ${n.body || ""}`, "info", 4000); }); }
  return tid;
}
export async function enablePush() {
  if (!pushSupported()) throw new AppError("This browser/WebView does not support web push.");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new AppError("Notification permission was not granted.");
  await registerToken(); ls.set("gbz.push", true);
}
export async function disablePush() {
  ls.set("gbz.push", false);
  const tid = ls.get("gbz.pushTokenId", null);
  try { const m = await loadMessaging(); if (m) await m.mod.deleteToken(m.messaging); } catch (e) { /* ignore */ }
  if (tid && me()) await deleteDoc(doc(db, "users", me(), "pushTokens", tid)).catch(() => {});
  ls.set("gbz.pushTokenId", null);
}
// On login: refresh this device's token (handles rotation) and prune stale tokens from other devices.
export async function refreshPushOnLogin() {
  if (!pushEnabledHere()) return;
  try {
    await registerToken();
    const s = await getDocs(collection(db, "users", me(), "pushTokens"));
    const cutoff = Date.now() - 60 * 24 * 3600 * 1000;
    await Promise.all(s.docs.filter((d) => tsMs(d.data().updatedAt) && tsMs(d.data().updatedAt) < cutoff).map((d) => deleteDoc(d.ref)));
  } catch (e) { console.warn("push refresh", e); }
}
export async function pushLogoutCleanup() { if (ls.get("gbz.push", false)) await disablePush().catch(() => {}); }
