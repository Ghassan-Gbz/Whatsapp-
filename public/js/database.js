// Shared application state, event bus, Firestore references and small caches.
import { db, auth, doc, collection, getDoc } from "./firebase.js";
import { OWNER_UID, OWNER_EMAIL } from "../firebase-config.js";
import { tsMs } from "./utils.js";

export const DEFAULT_CONFIG = {
  appName: "GBZ Chat",
  welcomeMessage: "Premium real-time messaging.",
  banner: { active: false, text: "", level: "info" },
  maintenance: { active: false, message: "" },
  registrationOpen: true,
  features: { statuses: true, channels: true, communities: true, groups: true, imageSharing: true },
  branding: { accent: "#25d9a0" }
};
export const DEFAULT_PRIVATE = {
  blocked: [], mutedStatus: [],
  privacy: { readReceipts: true, statusAudience: "contacts", statusList: [] },
  notif: { messages: true, groups: true, reactions: true, mentions: true, preview: true },
  chatPrefs: {}
};
export const DEFAULT_VIS = { photo: "everyone", bio: "everyone", lastseen: "contacts", online: "contacts" };

export const state = {
  user: null,          // Firebase Auth user
  profile: null,       // users/{uid}
  photo: "", bio: "",
  vis: { ...DEFAULT_VIS },
  priv: structuredClone(DEFAULT_PRIVATE),
  config: structuredClone(DEFAULT_CONFIG),
  chats: new Map(),    // chatId -> chat
  chatsLoaded: false,
  owner: false
};
export const me = () => auth.currentUser?.uid || null;

export const bus = new EventTarget();
export const emit = (name, detail) => bus.dispatchEvent(new CustomEvent(name, { detail }));
export const on = (name, fn) => { const h = (e) => fn(e.detail); bus.addEventListener(name, h); return () => bus.removeEventListener(name, h); };

// Client-side owner hint only. Real authorization = firestore.rules.
export const looksLikeOwner = (u = auth.currentUser) =>
  !!u && u.uid === OWNER_UID && u.email === OWNER_EMAIL && u.emailVerified === true;

export const dmId = (a, b) => (a < b ? `dm_${a}_${b}` : `dm_${b}_${a}`);
export const selfId = (uid) => `self_${uid}`;

export const R = {
  user: (uid) => doc(db, "users", uid),
  meta: (uid, name) => doc(db, "users", uid, "meta", name),
  chat: (id) => doc(db, "chats", id),
  messages: (id) => collection(db, "chats", id, "messages"),
  username: (n) => doc(db, "usernames", n),
  config: (id = "public") => doc(db, "app_config", id),
  channel: (id) => doc(db, "channels", id)
};

// Group of snapshot unsubscribers for clean teardown (no leaked listeners).
export class Listeners {
  constructor() { this.fns = []; }
  add(fn) { if (typeof fn === "function") this.fns.push(fn); return fn; }
  clear() { this.fns.splice(0).forEach((f) => { try { f(); } catch (e) { /* ignore */ } }); }
}

// getDoc that treats permission-denied (hidden by privacy rules) as "not visible".
export async function safeGet(ref) {
  try { const s = await getDoc(ref); return s.exists() ? s : null; }
  catch (e) { if (e.code === "permission-denied") return null; throw e; }
}

// ---------- user caches ----------
const users = new Map(); const inflight = new Map();
const photos = new Map(); const photoInflight = new Map();
const TTL = 5 * 60 * 1000;
export const peekUser = (uid) => (uid === me() && state.profile ? state.profile : users.get(uid)?.data || null);
export async function getUser(uid) {
  if (!uid) return { uid: "", name: "Unknown", username: "", deleted: true };
  if (uid === me() && state.profile) return state.profile;
  const c = users.get(uid); if (c && Date.now() - c.ts < TTL) return c.data;
  if (inflight.has(uid)) return inflight.get(uid);
  const p = (async () => {
    let data;
    try {
      const s = await getDoc(R.user(uid));
      data = s.exists() ? { uid, ...s.data(), createdMs: tsMs(s.data().createdAt) } : { uid, name: "Deleted user", username: "", deleted: true };
    } catch (e) { data = { uid, name: "Unknown user", username: "", deleted: true }; }
    users.set(uid, { data, ts: Date.now() }); inflight.delete(uid); return data;
  })();
  inflight.set(uid, p); return p;
}
export const getUsers = (uids) => Promise.all([...new Set(uids)].map(getUser));
export function cacheUser(uid, data) { users.set(uid, { data: { uid, ...data }, ts: Date.now() }); }
export function dropUserCache(uid) { users.delete(uid); photos.delete(uid); }

export const peekPhoto = (uid) => (uid === me() ? state.photo : photos.get(uid)?.url || "");
export async function getPhoto(uid) {
  if (uid === me()) return state.photo;
  const c = photos.get(uid); if (c && Date.now() - c.ts < TTL) return c.url;
  if (photoInflight.has(uid)) return photoInflight.get(uid);
  const p = (async () => {
    let url = "";
    try { const s = await safeGet(R.meta(uid, "photo")); url = s?.data().photoURL || ""; } catch (e) { /* hidden */ }
    photos.set(uid, { url, ts: Date.now() }); photoInflight.delete(uid); return url;
  })();
  photoInflight.set(uid, p); return p;
}
// Fill in avatar photos lazily after rendering.
export function hydrateAvatars(root = document) {
  root.querySelectorAll(".av[data-av-uid]:not([data-av-done])").forEach((el) => {
    el.dataset.avDone = "1";
    if (el.classList.contains("has-photo")) return;
    getPhoto(el.dataset.avUid).then((url) => {
      if (url && el.isConnected) { el.style.backgroundImage = `url("${url}")`; el.classList.add("has-photo"); }
    });
  });
}

export const isBlocked = (uid) => state.priv.blocked?.includes(uid);
export const chatPref = (chatId) => state.priv.chatPrefs?.[chatId] || {};

export async function peerPresence(uid) {
  const [o, l] = await Promise.all([safeGet(R.meta(uid, "online")), safeGet(R.meta(uid, "lastseen"))]);
  return { online: o ? (o.data().online === true && Date.now() - tsMs(o.data().ts) < 6 * 60 * 1000) : null, lastSeen: l ? tsMs(l.data().lastSeen) : null };
}
