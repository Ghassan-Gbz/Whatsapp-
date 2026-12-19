// Chat screen: realtime messages with pagination, composer, actions, receipts, typing, search.
import {
  db, doc, collection, query, orderBy, limit, startAfter, onSnapshot, getDocs, updateDoc, deleteDoc, deleteField,
  arrayUnion, arrayRemove, increment, serverTimestamp, Timestamp, writeBatch, where
} from "./firebase.js";
import {
  state, R, me, on, getUser, getUsers, peekUser, peekPhoto, getPhoto, peerPresence, hydrateAvatars, chatPref, isBlocked, emit
} from "./database.js";
import {
  esc, icon, avatarHtml, formatText, fmtTime, fmtDay, fmtFull, tsMs, delegate, openSheet, menuSheet, confirmDialog,
  toast, handleError, AppError, copyText, EMOJIS, compressImage, pickImage, debounce, emptyState, busy
} from "./utils.js";
import { normalizeChat, virtualChat, ensureChatDoc, peerOf, chatDisplay, setChatPref } from "./chats.js";
import { setPriv, blockUser, unblockUser, presenceText } from "./users.js";
import { reportDialog } from "./moderation.js";
import { notifyUser } from "./notifications.js";

const PAGE = 30;
const EDIT_WINDOW = 15 * 60 * 1000;
export const WALLPAPERS = { default: "Default", aurora: "Aurora", midnight: "Midnight", forest: "Forest", sunset: "Sunset", plain: "Plain" };
const QUICK = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

// ---------- sending (also used by forwarding) ----------
export async function sendMessage(chat, { text = "", type = "text", image = "", replyTo = null, forwarded = false }) {
  if (!chat.members.includes(me())) throw new AppError("You are not a member of this chat.");
  if (state.profile?.restricted) throw new AppError("Your account is restricted.");
  if (chat.type === "dm" && isBlocked(peerOf(chat))) throw new AppError("Unblock this user to send messages.");
  text = String(text).slice(0, 4000);
  if (type === "text" && !text.trim()) throw new AppError("Message is empty.");
  if (chat.virtual || !state.chats.has(chat.id)) await ensureChatDoc(chat);
  const mref = doc(collection(db, "chats", chat.id, "messages"));
  const ttl = chat.ttl || 0;
  const mentions = [];
  if (chat.type === "group") {
    for (const m of text.matchAll(/(^|\s)@([a-z0-9_]{3,20})\b/g)) {
      const u = chat.members.map(peekUser).find((x) => x && x.username === m[2]);
      if (u && u.uid !== me()) mentions.push(u.uid);
    }
  }
  const data = {
    senderId: me(), text, type, createdAt: serverTimestamp(), editedAt: null, deletedFor: [], deletedForEveryone: false,
    replyTo, reactions: {}, readBy: [me()], deliveredTo: [me()], starredBy: [], forwarded,
    expiresAt: ttl ? Timestamp.fromMillis(Date.now() + ttl * 1000) : null, mentions
  };
  if (type === "image") data.image = image;
  const upd = {
    lastMessage: { id: mref.id, text: text.slice(0, 120), senderId: me(), type, senderName: state.profile?.name || "" },
    lastMessageAt: serverTimestamp()
  };
  chat.members.filter((m) => m !== me()).forEach((m) => { upd[`unread.${m}`] = increment(1); });
  const b = writeBatch(db); b.set(mref, data); b.update(R.chat(chat.id), upd);
  await b.commit();
  mentions.forEach((uid) => notifyUser(uid, { type: "mention", text: `${state.profile.name} mentioned you: ${text.slice(0, 80)}`, chatId: chat.id }).catch(() => {}));
  return mref.id;
}

function normMsg(d) {
  const x = d.data({ serverTimestamps: "estimate" });
  return {
    id: d.id, ...x, createdMs: tsMs(x.createdAt), expiresMs: tsMs(x.expiresAt), editedMs: tsMs(x.editedAt),
    deletedFor: x.deletedFor || [], readBy: x.readBy || [], deliveredTo: x.deliveredTo || [], reactions: x.reactions || {},
    starredBy: x.starredBy || [], pending: d.metadata.hasPendingWrites, _snap: d
  };
}

export async function mountChat(container, { id }) {
  const uid = me();
  let chat = state.chats.get(id) || virtualChat(id);
  const isSelfOrDm = id.startsWith("dm_") || id.startsWith("self_");
  if (isSelfOrDm && !chat.members.includes(uid)) { container.innerHTML = `<div class="page"><header class="topbar"><button class="icon-btn" data-action="back">${icon("back")}</button></header>${emptyState("lock", "No access", "You can't open this conversation.")}</div>`; return delegate(container, { back: () => history.back() }); }

  container.innerHTML = `
  <div class="chat-page">
    <header class="chat-head">
      <button class="icon-btn" data-action="back" aria-label="Back">${icon("back")}</button>
      <button class="head-main" data-action="info"><span id="h-av"></span><span class="head-text"><b id="h-title"></b><small id="h-sub"></small></span></button>
      <button class="icon-btn" data-action="search" aria-label="Search in chat">${icon("search", 20)}</button>
      <button class="icon-btn" data-action="menu" aria-label="Chat menu">${icon("more", 20)}</button>
    </header>
    <div class="chat-search" id="cs" hidden><input id="csq" type="search" placeholder="Search messages in this chat" aria-label="Search messages"><small id="cs-note"></small></div>
    <button class="pinned-bar" id="pinbar" data-action="gopin" hidden></button>
    <div class="msg-scroll" id="scroll"><div id="older" class="older"></div><div id="msgs" class="msgs"></div><div id="typing" class="typing-ind" hidden><span></span><span></span><span></span></div></div>
    <button class="to-bottom" id="tobottom" data-action="bottom" hidden aria-label="Scroll to latest">${icon("chevron", 20)}</button>
    <div id="replybar" class="reply-bar" hidden></div>
    <div id="cstate" class="composer-note" hidden></div>
    <div id="emoji" class="emoji-panel" hidden>${EMOJIS.map((e) => `<button type="button" data-action="emo" data-e="${e}">${e}</button>`).join("")}</div>
    <form class="composer" id="composer" autocomplete="off">
      <button type="button" class="icon-btn" data-action="emojis" aria-label="Emoji">${icon("smile")}</button>
      <button type="button" class="icon-btn" data-action="attach" aria-label="Send image">${icon("image")}</button>
      <textarea id="input" rows="1" maxlength="4000" placeholder="Message" aria-label="Message"></textarea>
      <button type="submit" class="send-btn" aria-label="Send">${icon("send", 20)}</button>
    </form>
  </div>`;
  const $ = (s) => container.querySelector(s);
  const scroller = $("#scroll"), msgsEl = $("#msgs"), input = $("#input");
  const msgs = new Map();
  const unsubs = []; let cursor = null; let hasMore = true; let loadingOlder = false; let firstLoad = true;
  let replyTo = null; let editing = null; let searchQ = ""; let searchLoaded = false;
  const marked = new Set(); let lastTypingWrite = 0; let typingTimer = null; let presence = null; let dead = false;

  // ---------- header ----------
  function drawHeader() {
    const d = chatDisplay(chat);
    $("#h-title").textContent = d.name;
    $("#h-av").innerHTML = avatarHtml({ name: d.name, uid: d.uid, photo: d.photo, size: 40 });
    hydrateAvatars($("#h-av"));
    const typers = Object.entries(chat.typing || {}).filter(([k, v]) => k !== uid && Date.now() - Number(v) < 6000).map(([k]) => peekUser(k)?.name || "Someone");
    let sub = "";
    if (typers.length) sub = chat.type === "dm" ? "typing…" : `${typers.join(", ")} typing…`;
    else if (chat.type === "dm") sub = presenceText(presence);
    else if (chat.type === "self") sub = "Notes & saved messages";
    else sub = `${chat.members.length} members`;
    const el = $("#h-sub"); el.textContent = sub; el.classList.toggle("typing", !!typers.length);
    $("#typing").hidden = !typers.length;
    const pb = $("#pinbar");
    if (chat.pinned?.id) { pb.hidden = false; pb.innerHTML = `${icon("pin", 16)}<span>${esc(chat.pinned.text || "Pinned message")}</span>`; } else pb.hidden = true;
    scroller.className = `msg-scroll wall-${chatPref(id).wallpaper || "default"}`;
  }
  function drawComposerState() {
    const n = $("#cstate"); let msg = "";
    const isAdmin = chat.admins?.includes(uid);
    if (state.profile?.restricted) msg = "Your account is restricted by the app owner.";
    else if (chat.type === "dm" && isBlocked(peerOf(chat))) msg = "You blocked this user. Unblock them to send messages.";
    else if ((chat.type === "group" || chat.type === "community") && !chat.members.includes(uid)) msg = "You are no longer a member of this chat.";
    else if ((chat.type === "group" || chat.type === "community") && chat.announceOnly && !isAdmin) msg = "Only admins can send messages here.";
    n.hidden = !msg; n.textContent = msg;
    $("#composer").hidden = !!msg;
  }

  // ---------- rendering ----------
  function visible() {
    const cleared = chatPref(id).clearedAt || 0; const now = Date.now();
    let arr = [...msgs.values()].filter((m) => !m.deletedFor.includes(uid) && m.createdMs > cleared && !(m.expiresMs && m.expiresMs <= now));
    if (searchQ) arr = arr.filter((m) => !m.deletedForEveryone && (m.text || "").toLowerCase().includes(searchQ));
    return arr.sort((a, b) => a.createdMs - b.createdMs);
  }
  function ticks(m) {
    if (m.pending) return `<span class="tick pending">${icon("clock", 13)}</span>`;
    const others = chat.members.filter((x) => x !== uid);
    if (!others.length) return `<span class="tick">${icon("check", 14)}</span>`;
    if (others.every((x) => m.readBy.includes(x))) return `<span class="tick read">${icon("checks", 15)}</span>`;
    if (others.some((x) => m.deliveredTo.includes(x))) return `<span class="tick">${icon("checks", 15)}</span>`;
    return `<span class="tick">${icon("check", 14)}</span>`;
  }
  function bubble(m) {
    const mine = m.senderId === uid; const grp = chat.type === "group" || chat.type === "community";
    const name = grp && !mine ? peekUser(m.senderId)?.name || "…" : "";
    if (m.deletedForEveryone) return `<div class="msg ${mine ? "out" : "in"} deleted" data-id="${m.id}"><div class="bubble"><i>${icon("ban", 14)} This message was deleted</i><div class="meta">${fmtTime(m.createdMs)}</div></div></div>`;
    const reacts = Object.values(m.reactions || {}); const counts = {}; reacts.forEach((e) => { counts[e] = (counts[e] || 0) + 1; });
    const rhtml = Object.keys(counts).length ? `<div class="reacts">${Object.entries(counts).map(([e, n]) => `<button class="react ${m.reactions[uid] === e ? "mine" : ""}" data-action="react" data-id="${m.id}" data-e="${e}">${e}${n > 1 ? `<small>${n}</small>` : ""}</button>`).join("")}</div>` : "";
    const rq = m.replyTo ? `<div class="quote" data-action="goto" data-id="${esc(m.replyTo.id)}"><b>${m.replyTo.senderId === uid ? "You" : esc(peekUser(m.replyTo.senderId)?.name || "…")}</b><span>${esc(m.replyTo.type === "image" ? "📷 Photo" : m.replyTo.text)}</span></div>` : "";
    let body = formatText(m.text || "", { mentions: grp });
    if (searchQ) body = body.replace(new RegExp(`(${searchQ.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})(?![^<]*>)`, "gi"), "<mark>$1</mark>");
    return `<div class="msg ${mine ? "out" : "in"}" data-id="${m.id}"><div class="bubble" data-action="actions" data-id="${m.id}">
      ${name ? `<div class="sender" style="--h:${[...m.senderId].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 0)}">${esc(name)}</div>` : ""}
      ${m.forwarded ? `<div class="fwd">${icon("forward", 12)} Forwarded</div>` : ""}${rq}
      ${m.type === "image" && m.image ? `<img class="m-img" src="${esc(m.image)}" alt="Photo" loading="lazy" data-action="viewimg" data-id="${m.id}">` : ""}
      ${body ? `<div class="txt">${body}</div>` : ""}
      <div class="meta">${m.starredBy.includes(uid) ? `<span class="starred">${icon("star", 12)}</span>` : ""}${m.expiresMs ? icon("clock", 11) : ""}${m.editedMs ? "<em>edited</em>" : ""}<span>${fmtTime(m.createdMs)}</span>${mine ? ticks(m) : ""}</div>
      ${rhtml}</div></div>`;
  }
  let raf = 0;
  const render = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; if (!dead) draw(); }); };
  function draw() {
    const arr = visible();
    const nearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 140;
    const prevH = scroller.scrollHeight, prevTop = scroller.scrollTop;
    let html = "", lastDay = "";
    for (const m of arr) {
      const day = fmtDay(m.createdMs);
      if (day !== lastDay) { lastDay = day; html += `<div class="day-sep"><span>${esc(day)}</span></div>`; }
      html += bubble(m);
    }
    if (!arr.length) html = firstLoad ? "" : searchQ ? emptyState("search", "No matches", "Nothing found in the loaded messages.") : `<div class="empty-chat">${icon("lock", 22)}<p>${chat.type === "self" ? "Save notes and messages to yourself." : "No messages yet. Say hello!"}</p></div>`;
    msgsEl.innerHTML = html;
    const last = arr[arr.length - 1];
    if (firstLoad || (nearBottom && !loadingOlder) || last?.senderId === uid && last.pending) scroller.scrollTop = scroller.scrollHeight;
    else if (loadingOlder) scroller.scrollTop = prevTop + (scroller.scrollHeight - prevH);
    $("#older").innerHTML = hasMore && arr.length ? '<span class="older-hint">Loading older messages…</span>' : "";
    hydrateAvatars(msgsEl);
  }

  // ---------- data ----------
  function absorb(snap) {
    snap.docChanges().forEach((ch) => { if (ch.type !== "removed") msgs.set(ch.doc.id, normMsg(ch.doc)); });
  }
  const mq = query(R.messages(id), orderBy("createdAt", "desc"), limit(PAGE));
  unsubs.push(onSnapshot(mq, { includeMetadataChanges: true }, (snap) => {
    absorb(snap);
    if (!cursor && snap.docs.length) { cursor = snap.docs[snap.docs.length - 1]; hasMore = snap.docs.length >= PAGE; }
    if (!snap.metadata.fromCache && !snap.docs.length) hasMore = false;
    const senders = [...new Set([...msgs.values()].map((m) => m.senderId))].filter((s) => !peekUser(s));
    if (senders.length) getUsers(senders).then(render);
    render(); firstLoad = false; markRead(); purgeExpired();
  }, (e) => {
    firstLoad = false;
    if (e.code === "permission-denied") { msgsEl.innerHTML = emptyState("lock", "No access", "You are not allowed to view this conversation."); $("#composer").hidden = true; }
    else handleError(e, "messages");
  }));
  async function loadOlder() {
    if (loadingOlder || !hasMore || !cursor) return;
    loadingOlder = true;
    try {
      const s = await getDocs(query(R.messages(id), orderBy("createdAt", "desc"), startAfter(cursor), limit(PAGE)));
      s.docs.forEach((d) => msgs.set(d.id, normMsg(d)));
      if (s.docs.length) cursor = s.docs[s.docs.length - 1];
      hasMore = s.docs.length >= PAGE; draw();
    } catch (e) { handleError(e, "older"); } finally { loadingOlder = false; }
  }
  scroller.addEventListener("scroll", () => {
    if (scroller.scrollTop < 90) loadOlder();
    $("#tobottom").hidden = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 400;
  }, { passive: true });

  if (!chat.virtual) { /* chat doc comes from the global listener; also watch it for live metadata */ }
  unsubs.push(onSnapshot(R.chat(id), (s) => {
    if (s.exists()) { chat = normalizeChat(s); } else if (!chat.virtual && !state.chats.has(id)) { chat = { ...chat, virtual: true }; }
    drawHeader(); drawComposerState(); render();
  }, (e) => {
    if (e.code === "permission-denied" && !isSelfOrDm) { msgsEl.innerHTML = emptyState("lock", "No access", "You are not a member of this chat."); $("#composer").hidden = true; }
  }));
  const onPriv = () => { drawHeader(); drawComposerState(); render(); };
  const offPriv = on("priv", onPriv);
  drawHeader(); drawComposerState();
  if (chat.type === "dm") { const p = peerOf(chat); getUser(p).then(drawHeader); peerPresence(p).then((x) => { presence = x; drawHeader(); }).catch(() => {}); }
  if (chat.type === "group" || chat.type === "community") getUsers(chat.members.slice(0, 100)).then(() => { drawHeader(); render(); });
  typingTimer = setInterval(() => { if (Object.keys(chat.typing || {}).length) drawHeader(); }, 2000);

  // ---------- receipts + cleanup ----------
  async function markRead() {
    if (document.hidden || chat.virtual || !chat.members.includes(uid)) return;
    const incoming = [...msgs.values()].filter((m) => m.senderId !== uid && !m.deletedForEveryone && !marked.has(m.id) && !m.pending);
    const readEnabled = state.priv.privacy.readReceipts !== false;
    const toRead = incoming.filter((m) => readEnabled ? !m.readBy.includes(uid) : !m.deliveredTo.includes(uid)).slice(0, 25);
    toRead.forEach((m) => marked.add(m.id));
    try {
      if (toRead.length) {
        const b = writeBatch(db);
        toRead.forEach((m) => b.update(doc(db, "chats", id, "messages", m.id), readEnabled ? { readBy: arrayUnion(uid) } : { deliveredTo: arrayUnion(uid) }));
        await b.commit();
      }
      if ((chat.unread?.[uid] || 0) > 0) await updateDoc(R.chat(id), { [`unread.${uid}`]: 0 });
    } catch (e) { toRead.forEach((m) => marked.delete(m.id)); console.warn("markRead", e); }
  }
  const onVis = () => { if (!document.hidden) markRead(); };
  document.addEventListener("visibilitychange", onVis);
  let purged = false;
  async function purgeExpired() {
    if (purged || chat.virtual) return; purged = true;
    try {
      const s = await getDocs(query(R.messages(id), where("expiresAt", "<=", Timestamp.now()), limit(20)));
      await Promise.all(s.docs.map((d) => deleteDoc(d.ref).catch(() => {})));
    } catch (e) { /* best effort */ }
  }

  // ---------- composer ----------
  function autosize() { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 130) + "px"; }
  function setReply(m) {
    replyTo = m; const bar = $("#replybar");
    if (!m) { bar.hidden = true; return; }
    bar.hidden = false;
    bar.innerHTML = `<div><b>${editing ? "Editing message" : `Replying to ${m.senderId === uid ? "yourself" : esc(peekUser(m.senderId)?.name || "")}`}</b><span>${esc(m.type === "image" ? "📷 Photo" : m.text)}</span></div><button type="button" class="icon-btn" data-action="cancelreply" aria-label="Cancel">${icon("x", 18)}</button>`;
  }
  function stopTyping() { if (chat.virtual) return; lastTypingWrite = 0; updateDoc(R.chat(id), { [`typing.${uid}`]: 0 }).catch(() => {}); }
  input.addEventListener("input", () => {
    autosize();
    if (chat.virtual || chat.type === "self" || !input.value.trim()) return;
    if (Date.now() - lastTypingWrite > 3000) { lastTypingWrite = Date.now(); updateDoc(R.chat(id), { [`typing.${uid}`]: Date.now() }).catch(() => {}); }
  });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(hover:hover)").matches) { e.preventDefault(); $("#composer").requestSubmit(); } });
  let sending = false;
  $("#composer").addEventListener("submit", async (e) => {
    e.preventDefault(); if (sending) return;
    const text = input.value.trim(); if (!text) return;
    sending = true;
    try {
      if (editing) {
        const m = editing; editing = null; setReply(null); input.value = ""; autosize();
        if (Date.now() - m.createdMs > EDIT_WINDOW) throw new AppError("Messages can only be edited within 15 minutes.");
        await updateDoc(doc(db, "chats", id, "messages", m.id), { text, editedAt: serverTimestamp() });
      } else {
        const rt = replyTo ? { id: replyTo.id, text: (replyTo.text || "").slice(0, 100), senderId: replyTo.senderId, type: replyTo.type } : null;
        input.value = ""; autosize(); setReply(null); stopTyping();
        sendMessage(chat, { text, replyTo: rt }).catch((ex) => { handleError(ex, "send"); if (!input.value) { input.value = text; autosize(); } });
      }
    } catch (ex) { handleError(ex, "send"); } finally { sending = false; }
  });

  // ---------- message actions ----------
  async function showActions(m) {
    const mine = m.senderId === uid; const isAdmin = chat.admins?.includes(uid);
    const deleted = m.deletedForEveryone;
    const canEdit = mine && m.type === "text" && !deleted && Date.now() - m.createdMs < EDIT_WINDOW && !m.pending;
    const items = [
      !deleted && { key: "reply", icon: "reply", label: "Reply" },
      !deleted && m.text && { key: "copy", icon: "copy", label: "Copy text" },
      !deleted && { key: "forward", icon: "forward", label: "Forward" },
      !deleted && { key: "star", icon: "star", label: m.starredBy.includes(uid) ? "Remove star" : "Star message" },
      !deleted && chat.type !== "self" && { key: "pin", icon: "pin", label: chat.pinned?.id === m.id ? "Unpin" : "Pin message" },
      canEdit && { key: "edit", icon: "edit", label: "Edit (15 min window)" },
      { key: "info", icon: "info", label: "Message info" },
      { key: "delme", icon: "trash", label: "Delete for me", danger: true },
      !deleted && (mine || (isAdmin && chat.type !== "dm")) && { key: "delall", icon: "trash", label: "Delete for everyone", danger: true },
      !mine && !deleted && { key: "report", icon: "flag", label: "Report message", danger: true }
    ].filter(Boolean);
    const quick = deleted ? "" : `<div class="quick-react">${QUICK.map((e) => `<button data-q="${e}">${e}</button>`).join("")}</div>`;
    const s = openSheet(`${quick}<div class="menu-list">${items.map((it) => `<button class="menu-item ${it.danger ? "danger" : ""}" data-k="${it.key}">${icon(it.icon, 20)}<span>${esc(it.label)}</span></button>`).join("")}</div>`);
    s.el.addEventListener("click", async (e) => {
      const q = e.target.closest("[data-q]"), k = e.target.closest("[data-k]")?.dataset.k;
      if (!q && !k) return; s.close();
      try {
        if (q) return await toggleReaction(m, q.dataset.q);
        const ref = doc(db, "chats", id, "messages", m.id);
        if (k === "reply") { editing = null; setReply(m); input.focus(); }
        else if (k === "copy") { await copyText(m.text); toast("Copied", "success", 1500); }
        else if (k === "forward") await forwardDialog(m);
        else if (k === "star") await updateDoc(ref, { starredBy: m.starredBy.includes(uid) ? arrayRemove(uid) : arrayUnion(uid) });
        else if (k === "pin") await updateDoc(R.chat(id), { pinned: chat.pinned?.id === m.id ? null : { id: m.id, text: m.type === "image" ? "📷 Photo" : (m.text || "").slice(0, 100), by: uid } });
        else if (k === "edit") { editing = m; replyTo = m; setReply(m); input.value = m.text; autosize(); input.focus(); }
        else if (k === "info") {
          const others = chat.members.filter((x) => x !== uid);
          await getUsers(others);
          const li = (arr) => arr.length ? arr.map((x) => esc(peekUser(x)?.name || "…")).join(", ") : "—";
          openSheet(`<div class="card"><div class="lbl">Sent</div><p>${esc(fmtFull(m.createdMs))}</p>${m.editedMs ? `<div class="lbl">Edited</div><p>${esc(fmtFull(m.editedMs))}</p>` : ""}${m.expiresMs ? `<div class="lbl">Disappears</div><p>${esc(fmtFull(m.expiresMs))}</p>` : ""}<div class="lbl">Read by</div><p>${li(m.readBy.filter((x) => x !== m.senderId))}</p><div class="lbl">Delivered to</div><p>${li(m.deliveredTo.filter((x) => x !== m.senderId))}</p><small class="muted">Read info depends on each person's read-receipt setting.</small></div>`, { title: "Message info" });
        }
        else if (k === "delme") await updateDoc(ref, { deletedFor: arrayUnion(uid) });
        else if (k === "delall") { if (await confirmDialog({ title: "Delete for everyone?", message: "This removes the message for all members. They will see that it was deleted.", confirmText: "Delete", danger: true })) await updateDoc(ref, { deletedForEveryone: true, text: "", image: "" }); }
        else if (k === "report") reportDialog({ type: "message", targetId: m.senderId, targetName: peekUser(m.senderId)?.name || "", chatId: id, msgId: m.id, snapshot: m.type === "image" ? "[image]" : m.text });
      } catch (ex) { handleError(ex, "message action"); }
    });
  }
  async function toggleReaction(m, emoji) {
    const ref = doc(db, "chats", id, "messages", m.id);
    if (m.reactions[uid] === emoji) return updateDoc(ref, { [`reactions.${uid}`]: deleteField() });
    await updateDoc(ref, { [`reactions.${uid}`]: emoji });
    if (m.senderId !== uid) notifyUser(m.senderId, { type: "reaction", text: `${state.profile.name} reacted ${emoji} to your message`, chatId: id }).catch(() => {});
  }
  async function forwardDialog(m) {
    const targets = [...state.chats.values()].filter((c) => (c.type !== "community" || c.admins.includes(uid)) && c.members.includes(uid) && !(c.announceOnly && !c.admins.includes(uid)) && (c.type !== "dm" || !isBlocked(peerOf(c))));
    await getUsers(targets.filter((c) => c.type === "dm").map(peerOf));
    const s = openSheet(`<div class="list">${targets.map((c) => { const d = chatDisplay(c); return `<button class="row" data-t="${esc(c.id)}">${avatarHtml({ name: d.name, uid: d.uid, photo: d.photo, size: 40 })}<div class="row-main"><div class="row-title">${esc(d.name)}</div></div></button>`; }).join("") || "<p class='muted'>No chats to forward to yet.</p>"}</div>`, { title: "Forward to…" });
    hydrateAvatars(s.el);
    s.el.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-t]"); if (!b) return; s.close();
      try { await sendMessage(state.chats.get(b.dataset.t), { text: m.text || "", type: m.type, image: m.image || "", forwarded: true }); toast("Forwarded", "success", 1800); }
      catch (ex) { handleError(ex, "forward"); }
    });
  }

  // ---------- header menu ----------
  async function chatMenu() {
    const p = chatPref(id); const grp = chat.type === "group" || chat.type === "community"; const isAdmin = chat.admins?.includes(uid);
    const dmPeer = chat.type === "dm" ? peerOf(chat) : null;
    const k = await menuSheet([
      { key: "info", icon: "info", label: grp ? "Group info" : chat.type === "dm" ? "View profile" : "About this chat" },
      { key: "search", icon: "search", label: "Search messages" },
      { key: "mute", icon: "mute", label: p.muted ? "Unmute notifications" : "Mute notifications" },
      { key: "archive", icon: "archive", label: p.archived ? "Unarchive chat" : "Archive chat" },
      { key: "wall", icon: "image2", label: "Chat wallpaper" },
      chat.type !== "self" && (!grp || isAdmin) && { key: "ttl", icon: "clock", label: "Disappearing messages" },
      { key: "clear", icon: "trash", label: "Clear chat for me", danger: true },
      dmPeer && { key: isBlocked(dmPeer) ? "unblock" : "block", icon: "ban", label: isBlocked(dmPeer) ? "Unblock user" : "Block user", danger: true },
      dmPeer && { key: "report", icon: "flag", label: "Report user", danger: true },
      grp && { key: "reportg", icon: "flag", label: "Report group", danger: true }
    ]);
    try {
      if (k === "info") actions.info();
      else if (k === "search") actions.search();
      else if (k === "mute") await setChatPref(id, "muted", !p.muted);
      else if (k === "archive") { await setChatPref(id, "archived", !p.archived); if (!p.archived) location.hash = "#/chats"; }
      else if (k === "wall") {
        const w = await menuSheet(Object.entries(WALLPAPERS).map(([key, label]) => ({ key, icon: "image2", label })), "Wallpaper");
        if (w) await setChatPref(id, "wallpaper", w);
      } else if (k === "ttl") {
        const t = await menuSheet([{ key: "0", icon: "clock", label: "Off" }, { key: "86400", icon: "clock", label: "24 hours" }, { key: "604800", icon: "clock", label: "7 days" }], "Disappearing messages");
        if (t !== null) { if (chat.virtual) await ensureChatDoc(chat); await updateDoc(R.chat(id), { ttl: Number(t) }); toast(Number(t) ? "New messages will disappear (expired messages are hidden immediately and deleted when a client cleans up)." : "Disappearing messages off.", "info", 5000); }
      } else if (k === "clear") { if (await confirmDialog({ title: "Clear chat?", message: "Messages are hidden for you only. Others keep their copy.", confirmText: "Clear", danger: true })) { await setChatPref(id, "clearedAt", Date.now()); } }
      else if (k === "block") { if (await confirmDialog({ title: "Block this user?", message: "Neither of you will be able to send messages.", confirmText: "Block", danger: true })) await blockUser(dmPeer); }
      else if (k === "unblock") await unblockUser(dmPeer);
      else if (k === "report") reportDialog({ type: "user", targetId: dmPeer, targetName: peekUser(dmPeer)?.name });
      else if (k === "reportg") reportDialog({ type: "group", targetId: id, targetName: chat.name });
    } catch (ex) { handleError(ex, "chat menu"); }
  }

  const csBox = $("#cs");
  const runSearch = debounce(async () => {
    searchQ = $("#csq").value.trim().toLowerCase();
    if (searchQ && !searchLoaded && !chat.virtual) {
      searchLoaded = true; $("#cs-note").textContent = "Searching the latest 400 messages…";
      try { const s = await getDocs(query(R.messages(id), orderBy("createdAt", "desc"), limit(400))); s.docs.forEach((d) => msgs.set(d.id, normMsg(d))); } catch (e) { handleError(e, "search"); }
      $("#cs-note").textContent = "Searches the latest 400 messages only (Firestore has no full-text search).";
    }
    draw();
  }, 300);
  $("#csq").addEventListener("input", runSearch);

  const actions = {
    back: () => history.back(),
    info: () => { if (chat.type === "dm") location.hash = `#/user/${peerOf(chat)}`; else if (chat.type === "group" || chat.type === "community") location.hash = `#/chat/${id}/info`; },
    search: () => { csBox.hidden = !csBox.hidden; if (csBox.hidden) { searchQ = ""; $("#csq").value = ""; draw(); } else $("#csq").focus(); },
    menu: chatMenu,
    bottom: () => { scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" }); },
    gopin: () => { const el = msgsEl.querySelector(`[data-id="${chat.pinned?.id}"]`); if (el) el.scrollIntoView({ block: "center", behavior: "smooth" }); else toast("Pinned message is older than the loaded history.", "info"); },
    goto: (b) => { const el = msgsEl.querySelector(`[data-id="${b.dataset.id}"]`); if (el) { el.scrollIntoView({ block: "center", behavior: "smooth" }); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1200); } else toast("Original message isn't loaded.", "info"); },
    actions: (b, e) => { if (e.target.closest("[data-action=react],[data-action=viewimg],[data-action=goto],a")) return; const m = msgs.get(b.dataset.id); if (m) showActions(m); },
    react: (b) => { const m = msgs.get(b.dataset.id); if (m) toggleReaction(m, b.dataset.e).catch((x) => handleError(x, "react")); },
    viewimg: (b) => { const m = msgs.get(b.dataset.id); if (m?.image) openSheet(`<img class="full-img" src="${esc(m.image)}" alt="Photo">`, { center: true, cls: "img-sheet" }); },
    cancelreply: () => { editing = null; setReply(null); input.value = ""; autosize(); },
    emojis: () => { const p = $("#emoji"); p.hidden = !p.hidden; },
    emo: (b) => { input.value += b.dataset.e; input.focus(); autosize(); },
    attach: async () => {
      if (state.config.features?.imageSharing === false) return toast("Image sharing is disabled by the app owner.", "info");
      const f = await pickImage(); if (!f) return;
      toast("Compressing image…", "info", 1500);
      try {
        const data = await compressImage(f, { maxDim: 720 });
        const cap = input.value.trim(); input.value = ""; autosize();
        await sendMessage(chat, { type: "image", image: data, text: cap, replyTo: replyTo && !editing ? { id: replyTo.id, text: (replyTo.text || "").slice(0, 100), senderId: replyTo.senderId, type: replyTo.type } : null });
        setReply(null);
      } catch (ex) { handleError(ex, "image"); }
    }
  };
  const off = delegate(container, actions);

  return () => {
    dead = true; unsubs.forEach((u) => u()); off(); offPriv(); clearInterval(typingTimer); cancelAnimationFrame(raf);
    document.removeEventListener("visibilitychange", onVis); runSearch.cancel();
    if (!chat.virtual && input.value.trim()) stopTyping();
    else if (Date.now() - lastTypingWrite < 4000) stopTyping();
  };
}
