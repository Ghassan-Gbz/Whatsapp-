// Chat list: realtime listener, list UI, per-user chat preferences, direct-chat helpers.
import {
  db, collection, query, where, orderBy, limit, onSnapshot, getDoc, setDoc, updateDoc, serverTimestamp, arrayUnion
} from "./firebase.js";
import {
  state, R, me, emit, on, dmId, selfId, getUser, getUsers, peekUser, hydrateAvatars, chatPref, isBlocked
} from "./database.js";
import {
  esc, icon, avatarHtml, tsMs, fmtListTime, skeletonRows, emptyState, delegate, menuSheet, debounce, toast, handleError
} from "./utils.js";
import { setPriv } from "./users.js";
import { notifyIncoming } from "./notifications.js";

const delivered = new Set();

export function normalizeChat(d) {
  const x = d.data({ serverTimestamps: "estimate" });
  return { id: d.id, ...x, lastMs: tsMs(x.lastMessageAt), createdMs: tsMs(x.createdAt), unread: x.unread || {}, typing: x.typing || {}, members: x.members || [], admins: x.admins || [] };
}
export function startChats(listeners) {
  const q = query(collection(db, "chats"), where("members", "array-contains", me()), orderBy("lastMessageAt", "desc"), limit(150));
  listeners.add(onSnapshot(q, (snap) => {
    let marks = 0;
    snap.docChanges().forEach((ch) => {
      if (ch.type === "removed") { state.chats.delete(ch.doc.id); return; }
      const chat = normalizeChat(ch.doc); const prev = state.chats.get(chat.id);
      const myUnread = chat.unread[me()] || 0;
      if (chat.lastMessage && chat.lastMessage.senderId !== me() && myUnread > 0) {
        if (state.chatsLoaded && myUnread > (prev?.unread?.[me()] || 0)) notifyIncoming(chat);
        const mid = chat.lastMessage.id;
        if (mid && !delivered.has(mid) && marks < 20 && chat.type !== "community") {
          delivered.add(mid); marks++;
          updateDoc(doc_(chat.id, mid), { deliveredTo: arrayUnion(me()) }).catch(() => {});
        }
      }
      state.chats.set(chat.id, chat);
    });
    state.chatsLoaded = true; emit("chats");
  }, (e) => { console.error("chats listener", e); state.chatsLoaded = true; emit("chats"); handleError(e, "chats"); }));
}
import { doc } from "./firebase.js";
const doc_ = (chatId, msgId) => doc(db, "chats", chatId, "messages", msgId);

export const peerOf = (chat) => chat.members.find((m) => m !== me()) || me();
export function chatDisplay(chat) {
  if (chat.type === "self") return { name: `${state.profile?.name || "You"} (You)`, uid: me(), sub: "Message yourself" };
  if (chat.type === "dm") { const uid = peerOf(chat); const u = peekUser(uid); return { name: u?.name || "…", uid, sub: u ? `@${u.username}` : "" }; }
  return { name: chat.name || "Group", uid: "", photo: chat.photoURL || "", sub: `${chat.members.length} members` };
}
export function virtualChat(id) {
  if (id.startsWith("self_")) return { id, type: "self", members: [id.slice(5)], virtual: true, unread: {}, typing: {}, admins: [] };
  const [, a, b] = id.split("_");
  return { id, type: "dm", members: [a, b], virtual: true, unread: {}, typing: {}, admins: [] };
}
export async function ensureChatDoc(chat) {
  const ref = R.chat(chat.id); const s = await getDoc(ref);
  if (s.exists()) return;
  await setDoc(ref, { type: chat.type, members: chat.members, createdAt: serverTimestamp(), lastMessageAt: serverTimestamp(), lastMessage: null, unread: {}, typing: {}, pinned: null, ttl: 0 });
}
export function openDm(uid) {
  if (uid === me()) { location.hash = `#/chat/${selfId(uid)}`; return; }
  location.hash = `#/chat/${dmId(me(), uid)}`;
}
export const setChatPref = (chatId, key, value) => setPriv({ [`chatPrefs.${chatId}.${key}`]: value });

export function totalUnread() {
  let n = 0;
  for (const c of state.chats.values()) { if (chatPref(c.id).muted || chatPref(c.id).archived) continue; n += c.unread[me()] || 0; }
  return n;
}
export const previewText = (c) => {
  const m = c.lastMessage; if (!m) return c.type === "group" ? "Group created" : "No messages yet";
  const body = m.type === "image" ? "📷 Photo" : m.text || "";
  const pre = m.senderId === me() ? "You: " : (c.type === "group" || c.type === "community") && m.senderName ? `${m.senderName}: ` : "";
  return pre + body;
};

// ---------------- Chats tab ----------------
export function mountChatsTab(container) {
  let filter = "all"; let q = ""; let showArchived = false;
  container.innerHTML = `
    <div class="page tab-page">
      <header class="topbar big"><h1>${esc(state.config.appName)}</h1>
        <div class="top-actions"><button class="icon-btn" data-action="search" aria-label="Search">${icon("search")}</button><button class="icon-btn" data-action="menu" aria-label="Menu">${icon("more")}</button></div></header>
      <div class="searchbar">${icon("search", 18)}<input id="cl-q" type="search" placeholder="Search chats" aria-label="Filter chats"></div>
      <div class="pills" id="pills"><button class="pill active" data-action="f" data-f="all">All</button><button class="pill" data-action="f" data-f="unread">Unread</button><button class="pill" data-action="f" data-f="groups">Groups</button></div>
      <div id="list" class="list">${skeletonRows(7)}</div>
      <button class="fab" data-action="new" aria-label="New chat">${icon("plus", 26)}</button>
    </div>`;
  const list = container.querySelector("#list");

  async function render() {
    if (!state.chatsLoaded) return;
    let chats = [...state.chats.values()].filter((c) => c.type !== "community" && (c.type === "group" || c.lastMessage));
    await getUsers(chats.filter((c) => c.type === "dm").map(peerOf));
    const arch = chats.filter((c) => chatPref(c.id).archived);
    chats = chats.filter((c) => !!chatPref(c.id).archived === showArchived);
    if (filter === "unread") chats = chats.filter((c) => (c.unread[me()] || 0) > 0);
    if (filter === "groups") chats = chats.filter((c) => c.type === "group");
    if (q) chats = chats.filter((c) => chatDisplay(c).name.toLowerCase().includes(q) || previewText(c).toLowerCase().includes(q));
    chats.sort((a, b) => (chatPref(b.id).pinned ? 1 : 0) - (chatPref(a.id).pinned ? 1 : 0) || b.lastMs - a.lastMs);
    const rows = chats.map((c) => {
      const d = chatDisplay(c); const un = c.unread[me()] || 0; const p = chatPref(c.id);
      return `<a class="row chat-row" href="#/chat/${esc(c.id)}" data-chat="${esc(c.id)}">
        ${avatarHtml({ name: d.name, uid: d.uid, photo: d.photo, size: 52 })}
        <div class="row-main"><div class="row-top"><span class="row-title">${esc(d.name)}</span><span class="row-time ${un ? "accent" : ""}">${fmtListTime(c.lastMs)}</span></div>
        <div class="row-bottom"><span class="row-sub">${esc(previewText(c))}</span><span class="row-flags">${p.muted ? icon("mute", 16) : ""}${p.pinned ? icon("pin", 16) : ""}${un ? `<span class="badge ${p.muted ? "muted" : ""}">${un > 99 ? "99+" : un}</span>` : ""}</span></div></div></a>`;
    }).join("");
    const archRow = !showArchived && arch.length ? `<button class="row archive-row" data-action="archived">${icon("archive", 22)}<span>Archived chats</span><b>${arch.length}</b></button>` : "";
    list.innerHTML = archRow + (rows || (showArchived ? emptyState("archive", "No archived chats", "Archived conversations show up here.", '<button class="btn ghost" data-action="archived">Back to chats</button>') : q || filter !== "all" ? emptyState("search", "No chats found", "Try a different search or filter.") : emptyState("chats", "No conversations yet", "Find people by username and start your first real conversation.", '<button class="btn primary" data-action="new">Start a chat</button>')));
    hydrateAvatars(list);
  }
  const rerender = debounce(render, 60);
  const offs = [on("chats", rerender), on("priv", rerender)];
  render();

  const input = container.querySelector("#cl-q");
  input.addEventListener("input", debounce(() => { q = input.value.trim().toLowerCase(); render(); }, 200));

  // long-press / right-click menu per chat
  let timer = null;
  const openMenu = async (row) => {
    const id = row.dataset.chat; const p = chatPref(id);
    const k = await menuSheet([{ key: "pin", icon: "pin", label: p.pinned ? "Unpin chat" : "Pin chat" }, { key: "mute", icon: "mute", label: p.muted ? "Unmute" : "Mute notifications" }, { key: "archive", icon: "archive", label: p.archived ? "Unarchive" : "Archive" }]);
    try {
      if (k === "pin") await setChatPref(id, "pinned", !p.pinned);
      if (k === "mute") await setChatPref(id, "muted", !p.muted);
      if (k === "archive") await setChatPref(id, "archived", !p.archived);
    } catch (e) { handleError(e, "chatpref"); }
  };
  list.addEventListener("contextmenu", (e) => { const r = e.target.closest(".chat-row"); if (r) { e.preventDefault(); openMenu(r); } });
  list.addEventListener("touchstart", (e) => { const r = e.target.closest(".chat-row"); if (r) timer = setTimeout(() => { timer = "fired"; openMenu(r); }, 550); }, { passive: true });
  const cancel = () => { if (timer && timer !== "fired") clearTimeout(timer); };
  list.addEventListener("touchmove", cancel, { passive: true }); list.addEventListener("touchend", (e) => { cancel(); if (timer === "fired") { e.preventDefault(); timer = null; } });

  const off = delegate(container, {
    search: () => { location.hash = "#/search"; },
    new: () => { location.hash = "#/new"; },
    menu: async () => {
      const k = await menuSheet([{ key: "group", icon: "communities", label: "New group" }, { key: "self", icon: "user", label: "Message yourself" }, { key: "notif", icon: "bell", label: "Notifications" }, { key: "settings", icon: "settings", label: "Settings" }]);
      if (k === "group") location.hash = "#/newgroup"; if (k === "self") openDm(me()); if (k === "notif") location.hash = "#/notifications"; if (k === "settings") location.hash = "#/settings";
    },
    f: (b) => { filter = b.dataset.f; container.querySelectorAll(".pill").forEach((p) => p.classList.toggle("active", p === b)); render(); },
    archived: () => { showArchived = !showArchived; render(); }
  });
  return () => { offs.forEach((f) => f()); off(); rerender.cancel(); };
}
