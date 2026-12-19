// Groups (and shared community plumbing): create, info/admin controls, invites, join requests.
// Authorization is enforced by firestore.rules: only `admins` can change settings/membership,
// members may only remove THEMSELVES, and joining requires a valid invite document.
import {
  db, doc, collection, query, where, onSnapshot, getDoc, getDocs, setDoc, updateDoc, deleteDoc, writeBatch,
  serverTimestamp, arrayUnion, arrayRemove, Timestamp
} from "./firebase.js";
import { state, R, me, getUser, getUsers, peekUser, hydrateAvatars, chatPref, isBlocked, safeGet } from "./database.js";
import {
  esc, icon, avatarHtml, delegate, toast, handleError, AppError, confirmDialog, promptDialog, menuSheet, openSheet, busy,
  compressImage, pickImage, debounce, randomId, tsMs, fmtDateTime, copyText, emptyState, skeletonRows
} from "./utils.js";
import { contactList } from "./contacts.js";
import { searchPeople } from "./search.js";
import { normalizeChat, setChatPref } from "./chats.js";
import { notifyUser } from "./notifications.js";
import { reportDialog } from "./moderation.js";

export const MAX_MEMBERS = 100;

// Generic people picker (contacts + live search). Resolves with an array of uids or null.
export function pickPeople({ title = "Select people", exclude = [], max = 99, confirmText = "Done" } = {}) {
  return new Promise(async (resolve) => {
    const sel = new Map(); const results = new Map();
    const contacts = await contactList();
    contacts.forEach((u) => results.set(u.uid, u));
    const s = openSheet(`<input class="input" id="pp-q" type="search" placeholder="Search by username or name" aria-label="Search people"><div class="list pp-list" id="pp-l"></div><div class="dlg-actions"><button class="btn primary block" id="pp-ok">${esc(confirmText)} (<span id="pp-n">0</span>)</button></div>`, { title });
    const l = s.el.querySelector("#pp-l");
    const draw = () => {
      const users = [...new Map([...sel, ...results]).values()].filter((u) => !exclude.includes(u.uid) && u.uid !== me() && !isBlocked(u.uid));
      l.innerHTML = users.map((u) => `<label class="row">${avatarHtml({ name: u.name, uid: u.uid, size: 40 })}<div class="row-main"><div class="row-title">${esc(u.name)}</div><div class="row-sub">@${esc(u.username)}</div></div><input type="checkbox" class="switch" value="${esc(u.uid)}" ${sel.has(u.uid) ? "checked" : ""}></label>`).join("") || '<p class="muted center">Search for people by username to add them.</p>';
      s.el.querySelector("#pp-n").textContent = sel.size; hydrateAvatars(l);
    };
    draw();
    l.addEventListener("change", (e) => {
      const u = results.get(e.target.value) || sel.get(e.target.value); if (!u) return;
      if (e.target.checked) { if (sel.size >= max) { e.target.checked = false; return toast(`You can select at most ${max} people.`, "info"); } sel.set(u.uid, u); } else sel.delete(u.uid);
      s.el.querySelector("#pp-n").textContent = sel.size;
    });
    const run = debounce(async () => {
      const q = s.el.querySelector("#pp-q").value.trim();
      if (q.length < 2) { results.clear(); contacts.forEach((u) => results.set(u.uid, u)); return draw(); }
      try { const r = await searchPeople(q); results.clear(); r.forEach((u) => results.set(u.uid, u)); draw(); } catch (e) { handleError(e, "people"); }
    }, 350);
    s.el.querySelector("#pp-q").addEventListener("input", run);
    let done = false;
    s.el.querySelector("#pp-ok").onclick = () => { done = true; s.close(); resolve([...sel.keys()]); };
    new MutationObserver((_, o) => { if (!document.body.contains(s.root)) { o.disconnect(); if (!done) resolve(null); } }).observe(document.body, { childList: true });
  });
}

export function mountNewGroup(container, { community = false } = {}) {
  let photoURL = ""; let members = [];
  const label = community ? "community" : "group";
  const draw = async () => {
    const users = await getUsers(members);
    container.innerHTML = `
    <div class="page"><header class="topbar"><button class="icon-btn" data-action="back">${icon("back")}</button><h1>New ${label}</h1></header>
    <div class="page-body"><form id="gf" novalidate>
      <div class="reg-photo"><button type="button" class="photo-pick" data-action="photo">${avatarHtml({ name: community ? "C" : "G", photo: photoURL, size: 92 })}<span class="photo-badge">${icon("camera", 16)}</span></button></div>
      <div class="field"><label for="gn">${community ? "Community" : "Group"} name</label><input class="input" id="gn" maxlength="60" required></div>
      <div class="field"><label for="gd">Description</label><textarea class="input" id="gd" rows="3" maxlength="300"></textarea></div>
      ${community ? '<p class="muted small-note">Communities are announcement-first: only admins post. You can link groups after creating it.</p>' : ""}
      <div class="section-h">${members.length} participant${members.length === 1 ? "" : "s"} (max ${MAX_MEMBERS - 1} + you)</div>
      <div class="chips">${users.map((u) => `<span class="chip">${esc(u.name)}<button type="button" data-action="rm" data-uid="${esc(u.uid)}" aria-label="Remove">×</button></span>`).join("")}</div>
      <button type="button" class="btn ghost block" data-action="add">${icon("userplus", 18)} Add participants</button>
      <button class="btn primary block" type="submit" style="margin-top:14px">Create ${label}</button>
    </form></div></div>`;
  };
  const saved = {}; // preserve inputs across redraws
  const keep = () => { saved.n = container.querySelector("#gn")?.value ?? saved.n; saved.d = container.querySelector("#gd")?.value ?? saved.d; };
  const redraw = async () => { keep(); await draw(); container.querySelector("#gn").value = saved.n || ""; container.querySelector("#gd").value = saved.d || ""; };
  draw();
  container.addEventListener("submit", async (e) => {
    e.preventDefault(); const btn = container.querySelector("button[type=submit]");
    await busy(btn, async () => {
      try {
        const name = container.querySelector("#gn").value.trim(), desc = container.querySelector("#gd").value.trim();
        if (!name) throw new AppError(`Please enter a ${label} name.`);
        if (state.config.features?.[community ? "communities" : "groups"] === false) throw new AppError("This feature is disabled by the app owner.");
        const ref = doc(collection(db, "chats"));
        await setDoc(ref, {
          type: community ? "community" : "group", members: [me(), ...members], admins: [me()], createdBy: me(),
          createdAt: serverTimestamp(), name, desc, photoURL, announceOnly: community, joinApproval: false, groups: [],
          lastMessage: null, lastMessageAt: serverTimestamp(), unread: {}, typing: {}, pinned: null, ttl: 0
        });
        members.forEach((u) => notifyUser(u, { type: "group-add", text: `${state.profile.name} added you to ${name}`, chatId: ref.id }).catch(() => {}));
        toast(`${community ? "Community" : "Group"} created`, "success");
        location.hash = community ? `#/community/${ref.id}` : `#/chat/${ref.id}`;
      } catch (ex) { handleError(ex, "create group"); }
    });
  });
  const off = delegate(container, {
    back: () => history.back(),
    photo: async () => { const f = await pickImage(); if (!f) return; try { photoURL = await compressImage(f, { maxDim: 256 }); await redraw(); } catch (e) { handleError(e, "photo"); } },
    add: async () => { keep(); const r = await pickPeople({ title: "Add participants", exclude: members, max: MAX_MEMBERS - 1 - members.length }); if (r) { members = [...members, ...r]; await redraw(); } },
    rm: async (b) => { members = members.filter((m) => m !== b.dataset.uid); await redraw(); }
  });
  return off;
}

// -------------------- Group / community info + administration --------------------
export function mountGroupInfo(container, { id }) {
  let chat = null; let invites = []; let requests = []; let q = ""; let aux = [];
  const unsubs = [];
  container.innerHTML = `<div class="page"><header class="topbar"><button class="icon-btn" data-action="back">${icon("back")}</button><h1>Info</h1></header><div class="page-body" id="gi">${skeletonRows(3)}</div></div>`;
  const body = container.querySelector("#gi");
  const isAdmin = () => chat?.admins.includes(me());

  async function draw() {
    if (!chat) return;
    const users = await getUsers(chat.members);
    const mem = users.filter((u) => !q || u.name.toLowerCase().includes(q) || (u.username || "").includes(q))
      .sort((a, b) => Number(chat.admins.includes(b.uid)) - Number(chat.admins.includes(a.uid)) || a.name.localeCompare(b.name));
    const p = chatPref(id); const admin = isAdmin(); const member = chat.members.includes(me());
    body.innerHTML = `
      <div class="profile-hero">${avatarHtml({ name: chat.name, photo: chat.photoURL, size: 104 })}<h2>${esc(chat.name)}</h2>
        <div class="muted">${chat.type === "community" ? "Community" : "Group"} · ${chat.members.length} member${chat.members.length === 1 ? "" : "s"}</div>
        ${chat.desc ? `<p class="desc">${esc(chat.desc)}</p>` : ""}
        ${admin ? `<button class="btn small ghost" data-action="edit">${icon("edit", 16)} Edit info</button>` : ""}</div>
      ${chat.type === "community" ? `<div class="card"><button class="btn-row full" data-action="gocomm"><b>Linked groups</b>${icon("chevron", 18)}</button></div>` : ""}
      <div class="card setting-list">
        <label class="setting"><div><b>Mute notifications</b></div><input type="checkbox" class="switch" data-action="mute" ${p.muted ? "checked" : ""}></label>
        ${admin && chat.type === "group" ? `<label class="setting"><div><b>Announcement mode</b><small>Only admins can send messages</small></div><input type="checkbox" class="switch" data-action="announce" ${chat.announceOnly ? "checked" : ""}></label>` : ""}
        ${admin ? `<label class="setting"><div><b>Approve new members</b><small>Join via link needs admin approval. Turning this on revokes existing links.</small></div><input type="checkbox" class="switch" data-action="approval" ${chat.joinApproval ? "checked" : ""}></label>` : ""}
      </div>
      ${admin ? `<div class="section-h">Invite links</div><div class="card">
        ${invites.filter((i) => !i.revoked && i.expMs > Date.now()).map((i) => `<div class="invite"><code>…${esc(i.id.slice(-6))}</code><small>expires ${esc(fmtDateTime(i.expMs))}${i.requireApproval ? " · approval" : ""}</small><button class="btn small ghost" data-action="copylink" data-code="${esc(i.id)}">${icon("copy", 14)} Copy</button><button class="btn small ghost danger-t" data-action="revoke" data-code="${esc(i.id)}">Revoke</button></div>`).join("") || '<p class="muted">No active links.</p>'}
        <button class="btn ghost block" data-action="newlink">${icon("link", 16)} Create invite link (valid 7 days)</button></div>` : ""}
      ${admin && requests.length ? `<div class="section-h">Join requests (${requests.length})</div><div class="card">${requests.map((r) => `<div class="row"><div class="row-main"><div class="row-title">${esc(r.name)}</div><div class="row-sub">${esc(fmtDateTime(r.ms))}</div></div><button class="btn small primary" data-action="approve" data-uid="${esc(r.id)}">Approve</button><button class="btn small ghost" data-action="reject" data-uid="${esc(r.id)}">Reject</button></div>`).join("")}</div>` : ""}
      <div class="section-h">Members</div>
      ${admin ? `<button class="row" data-action="addmem"><span class="round-ic">${icon("userplus", 20)}</span><div class="row-main"><div class="row-title">Add participants</div></div></button>` : ""}
      <div class="searchbar">${icon("search", 18)}<input id="mq" type="search" placeholder="Search members" value="${esc(q)}"></div>
      <div class="list">${mem.map((u) => `<button class="row" data-action="member" data-uid="${esc(u.uid)}">${avatarHtml({ name: u.name, uid: u.uid, size: 44 })}<div class="row-main"><div class="row-title">${esc(u.name)}${u.uid === me() ? " (You)" : ""}</div><div class="row-sub">@${esc(u.username || "")}</div></div>${chat.admins.includes(u.uid) ? '<span class="tag">Admin</span>' : ""}</button>`).join("")}</div>
      <div class="stack" style="margin-top:14px">
        ${member ? `<button class="btn ghost block danger-t" data-action="leave">${icon("logout", 18)} Leave ${chat.type}</button>` : ""}
        <button class="btn ghost block danger-t" data-action="report">${icon("flag", 18)} Report ${chat.type}</button></div>`;
    hydrateAvatars(body);
    const mq = body.querySelector("#mq"); if (q) { mq.focus(); mq.setSelectionRange(q.length, q.length); }
  }
  unsubs.push(onSnapshot(R.chat(id), (s) => {
    if (!s.exists()) { body.innerHTML = emptyState("lock", "Not found", "This group no longer exists."); return; }
    chat = normalizeChat(s); draw();
    if (isAdmin() && !unsubs.admin) loadAdminData();
  }, (e) => { body.innerHTML = emptyState("lock", "No access", "You are not a member of this chat."); }));
  function loadAdminData() {
    unsubs.admin = true;
    unsubs.push(onSnapshot(query(collection(db, "invites"), where("chatId", "==", id)), (s) => { invites = s.docs.map((d) => ({ id: d.id, ...d.data(), expMs: tsMs(d.data().expiresAt) })); draw(); }, () => {}));
    unsubs.push(onSnapshot(collection(db, "chats", id, "requests"), (s) => { requests = s.docs.map((d) => ({ id: d.id, ...d.data(), ms: tsMs(d.data().createdAt) })); draw(); }, () => {}));
  }
  const upd = (patch) => updateDoc(R.chat(id), patch);
  const link = (code) => `${location.origin}${location.pathname}#/join/${code}`;
  container.addEventListener("input", debounce((e) => { if (e.target.id === "mq") { q = e.target.value.trim().toLowerCase(); draw(); } }, 250));
  const off = delegate(container, {
    back: () => history.back(),
    gocomm: () => { location.hash = `#/community/${id}`; },
    edit: async () => {
      const k = await menuSheet([{ key: "name", icon: "edit", label: "Change name" }, { key: "desc", icon: "edit", label: "Change description" }, { key: "photo", icon: "camera", label: "Change picture" }, chat.photoURL && { key: "nophoto", icon: "trash", label: "Remove picture" }]);
      if (k === "name") { const v = await promptDialog({ title: "Name", label: "Name", value: chat.name, maxLength: 60 }); if (v?.trim()) await upd({ name: v.trim() }); }
      if (k === "desc") { const v = await promptDialog({ title: "Description", label: "Description", value: chat.desc || "", maxLength: 300, multiline: true }); if (v !== null) await upd({ desc: v.trim() }); }
      if (k === "photo") { const f = await pickImage(); if (f) await upd({ photoURL: await compressImage(f, { maxDim: 256 }) }); }
      if (k === "nophoto") await upd({ photoURL: "" });
    },
    mute: (el) => setChatPref(id, "muted", el.checked),
    announce: (el) => upd({ announceOnly: el.checked }).catch((e) => { el.checked = !el.checked; handleError(e, "announce"); }),
    approval: async (el) => {
      try {
        await upd({ joinApproval: el.checked });
        if (el.checked) await Promise.all(invites.filter((i) => !i.revoked).map((i) => updateDoc(doc(db, "invites", i.id), { revoked: true })));
      } catch (e) { el.checked = !el.checked; handleError(e, "approval"); }
    },
    newlink: async (b) => busy(b, async () => {
      const code = randomId(24);
      await setDoc(doc(db, "invites", code), { chatId: id, chatName: chat.name, desc: (chat.desc || "").slice(0, 200), type: chat.type, createdBy: me(), createdAt: serverTimestamp(), expiresAt: Timestamp.fromMillis(Date.now() + 7 * 864e5), revoked: false, requireApproval: !!chat.joinApproval });
      await copyText(link(code)); toast("Invite link created and copied.", "success");
    }),
    copylink: async (b) => { await copyText(link(b.dataset.code)); toast("Link copied", "success", 1500); },
    revoke: (b) => updateDoc(doc(db, "invites", b.dataset.code), { revoked: true }).then(() => toast("Link revoked", "success")),
    approve: async (b) => {
      const uid = b.dataset.uid; const bt = writeBatch(db);
      if (chat.members.length >= MAX_MEMBERS) throw new AppError("This group is full (100 members).");
      bt.update(R.chat(id), { members: arrayUnion(uid) }); bt.delete(doc(db, "chats", id, "requests", uid)); await bt.commit();
      notifyUser(uid, { type: "group-join", text: `Your request to join ${chat.name} was approved`, chatId: id }).catch(() => {});
    },
    reject: (b) => deleteDoc(doc(db, "chats", id, "requests", b.dataset.uid)),
    addmem: async () => {
      const room = MAX_MEMBERS - chat.members.length; if (room <= 0) throw new AppError("This group is full (100 members).");
      const r = await pickPeople({ title: "Add participants", exclude: chat.members, max: room }); if (!r?.length) return;
      await upd({ members: arrayUnion(...r) });
      r.forEach((u) => notifyUser(u, { type: "group-add", text: `${state.profile.name} added you to ${chat.name}`, chatId: id }).catch(() => {}));
      toast("Members added", "success");
    },
    member: async (b) => {
      const uid = b.dataset.uid; const u = peekUser(uid); const admin = isAdmin(); const target = chat.admins.includes(uid);
      const k = await menuSheet([
        { key: "view", icon: "user", label: "View profile" },
        uid !== me() && { key: "msg", icon: "chats", label: "Message" },
        admin && uid !== me() && { key: target ? "demote" : "promote", icon: "shield", label: target ? "Remove admin" : "Make admin" },
        admin && uid !== me() && { key: "remove", icon: "trash", label: "Remove from group", danger: true }
      ], u?.name || "");
      if (k === "view") location.hash = `#/user/${uid}`;
      else if (k === "msg") (await import("./chats.js")).openDm(uid);
      else if (k === "promote") { await upd({ admins: arrayUnion(uid) }); notifyUser(uid, { type: "group-admin", text: `You are now an admin of ${chat.name}`, chatId: id }).catch(() => {}); }
      else if (k === "demote") { if (chat.admins.length <= 1) throw new AppError("A group needs at least one admin."); await upd({ admins: arrayRemove(uid) }); }
      else if (k === "remove") {
        if (!(await confirmDialog({ title: `Remove ${u?.name}?`, message: "They will lose access to this chat.", confirmText: "Remove", danger: true }))) return;
        const bt = writeBatch(db); bt.update(R.chat(id), { members: arrayRemove(uid), admins: arrayRemove(uid) }); bt.delete(doc(db, "chats", id, "joins", uid)); await bt.commit();
        notifyUser(uid, { type: "group-removed", text: `You were removed from ${chat.name}`, chatId: "" }).catch(() => {});
      }
    },
    leave: async () => {
      if (chat.admins.includes(me()) && chat.admins.length === 1 && chat.members.length > 1) throw new AppError("You're the only admin. Make someone else an admin before leaving.");
      if (!(await confirmDialog({ title: `Leave ${chat.name}?`, message: "You will stop receiving messages from this chat.", confirmText: "Leave", danger: true }))) return;
      const bt = writeBatch(db); bt.update(R.chat(id), { members: arrayRemove(me()), admins: arrayRemove(me()) }); bt.delete(doc(db, "chats", id, "joins", me())); await bt.commit();
      location.hash = "#/chats";
    },
    report: () => reportDialog({ type: "group", targetId: id, targetName: chat?.name })
  });
  return () => { unsubs.forEach((u) => typeof u === "function" && u()); off(); };
}

// -------------------- Invite landing page --------------------
export async function mountJoin(container, { code }) {
  container.innerHTML = `<div class="page"><header class="topbar"><button class="icon-btn" data-action="back">${icon("back")}</button><h1>Invitation</h1></header><div class="page-body" id="jb">${skeletonRows(2)}</div></div>`;
  const body = container.querySelector("#jb");
  let inv = null;
  try { const s = await getDoc(doc(db, "invites", code)); inv = s.exists() ? { id: s.id, ...s.data(), expMs: tsMs(s.data().expiresAt) } : null; } catch (e) { inv = null; }
  if (!inv) body.innerHTML = emptyState("link", "Invalid link", "This invitation doesn't exist or you can't use it.");
  else if (inv.revoked) body.innerHTML = emptyState("ban", "Link revoked", "An admin has revoked this invitation link.");
  else if (inv.expMs <= Date.now()) body.innerHTML = emptyState("clock", "Link expired", "Ask an admin for a fresh invitation link.");
  else {
    const already = state.chats.get(inv.chatId)?.members.includes(me());
    body.innerHTML = `<div class="profile-hero">${avatarHtml({ name: inv.chatName, size: 96 })}<h2>${esc(inv.chatName)}</h2><div class="muted">${inv.type === "community" ? "Community" : "Group"} invitation</div>${inv.desc ? `<p class="desc">${esc(inv.desc)}</p>` : ""}</div>
      <button class="btn primary block" data-action="join">${already ? "Open chat" : inv.requireApproval ? "Request to join" : "Join"}</button>`;
  }
  return delegate(container, {
    back: () => history.back(),
    join: (b) => busy(b, async () => {
      if (state.chats.get(inv.chatId)?.members.includes(me())) { location.hash = inv.type === "community" ? `#/community/${inv.chatId}` : `#/chat/${inv.chatId}`; return; }
      if (inv.requireApproval) {
        await setDoc(doc(db, "chats", inv.chatId, "requests", me()), { code, name: state.profile.name, createdAt: serverTimestamp() });
        toast("Request sent. An admin must approve it.", "success", 5000); location.hash = "#/chats"; return;
      }
      const bt = writeBatch(db);
      bt.set(doc(db, "chats", inv.chatId, "joins", me()), { code, createdAt: serverTimestamp() });
      bt.update(R.chat(inv.chatId), { members: arrayUnion(me()) });
      await bt.commit(); toast("Joined!", "success");
      location.hash = inv.type === "community" ? `#/community/${inv.chatId}` : `#/chat/${inv.chatId}`;
    })
  });
}
