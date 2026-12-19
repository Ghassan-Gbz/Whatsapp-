// Communities = announcement-first "chats" of type "community" that can link groups.
// Announcements are normal messages in the community chat (only admins may send; enforced by rules).
// Linking a group is an admin action on the community; the UI only offers groups YOU administer.
// NOTE: rules cannot cross-verify that the linker also administers the linked group (see README).
import { db, doc, onSnapshot, updateDoc, arrayUnion, arrayRemove } from "./firebase.js";
import { state, R, me, on, hydrateAvatars } from "./database.js";
import { esc, icon, avatarHtml, delegate, toast, handleError, AppError, openSheet, confirmDialog, emptyState, skeletonRows, fmtListTime } from "./utils.js";
import { normalizeChat } from "./chats.js";

export function mountCommunitiesTab(container) {
  container.innerHTML = `<div class="page tab-page"><header class="topbar big"><h1>Communities</h1><div class="top-actions"><button class="icon-btn" data-action="search">${icon("search")}</button></div></header><div class="page-body"><div id="cl">${skeletonRows(2)}</div></div>
    ${state.config.features?.communities === false ? "" : `<button class="fab" data-action="new" aria-label="New community">${icon("plus", 26)}</button>`}</div>`;
  const draw = () => {
    if (!state.chatsLoaded) return;
    if (state.config.features?.communities === false) { container.querySelector("#cl").innerHTML = emptyState("communities", "Communities are off", "The app owner has disabled communities."); return; }
    const list = [...state.chats.values()].filter((c) => c.type === "community").sort((a, b) => b.lastMs - a.lastMs);
    container.querySelector("#cl").innerHTML = list.length ? list.map((c) => `<a class="row" href="#/community/${esc(c.id)}">${avatarHtml({ name: c.name, photo: c.photoURL, size: 52 })}<div class="row-main"><div class="row-title">${esc(c.name)}</div><div class="row-sub">${c.members.length} members · ${(c.groups || []).length} groups</div></div><small class="muted">${fmtListTime(c.lastMs)}</small></a>`).join("") : emptyState("communities", "No communities yet", "Create a community to bring groups together under one roof with admin-only announcements. Join one through an invite link.", '<button class="btn primary" data-action="new">Create a community</button>');
  };
  draw(); const off1 = on("chats", draw);
  const off2 = delegate(container, { new: () => { location.hash = "#/newcommunity"; }, search: () => { location.hash = "#/search"; } });
  return () => { off1(); off2(); };
}

export function mountCommunity(container, { id }) {
  let chat = null;
  container.innerHTML = `<div class="page"><header class="topbar"><button class="icon-btn" data-action="back">${icon("back")}</button><h1>Community</h1></header><div class="page-body" id="cm">${skeletonRows(3)}</div></div>`;
  const body = container.querySelector("#cm");
  const admin = () => chat?.admins.includes(me());
  const unsub = onSnapshot(R.chat(id), (s) => {
    if (!s.exists()) { body.innerHTML = emptyState("lock", "Not found", "This community doesn't exist."); return; }
    chat = normalizeChat(s); draw();
  }, () => { body.innerHTML = emptyState("lock", "No access", "You are not a member of this community."); });
  function draw() {
    const groups = chat.groups || [];
    body.innerHTML = `<div class="profile-hero">${avatarHtml({ name: chat.name, photo: chat.photoURL, size: 96 })}<h2>${esc(chat.name)}</h2><div class="muted">Community · ${chat.members.length} members</div>${chat.desc ? `<p class="desc">${esc(chat.desc)}</p>` : ""}</div>
      <div class="card setting-list"><button class="btn-row full" data-action="ann">${icon("megaphone", 20)}<b>Announcements</b>${icon("chevron", 18)}</button><button class="btn-row full" data-action="manage">${icon("communities", 20)}<b>Members, invite links &amp; settings</b>${icon("chevron", 18)}</button></div>
      <div class="section-h">Groups in this community</div>
      ${groups.map((g) => { const mine = state.chats.get(g.id)?.members.includes(me()); return `<div class="row"><button class="row-link" data-action="opengroup" data-id="${esc(g.id)}" data-m="${mine ? 1 : 0}">${avatarHtml({ name: g.name, size: 44 })}<div class="row-main"><div class="row-title">${esc(g.name)}</div><div class="row-sub">${mine ? "You're a member" : "Ask a group admin for an invite link"}</div></div></button>${admin() ? `<button class="btn small ghost danger-t" data-action="unlink" data-id="${esc(g.id)}">Remove</button>` : ""}</div>`; }).join("") || '<p class="muted pad">No groups linked yet.</p>'}
      ${admin() ? `<button class="btn ghost block" data-action="link">${icon("plus", 18)} Add a group you administer</button>` : ""}`;
    hydrateAvatars(body);
  }
  const off = delegate(container, {
    back: () => history.back(),
    ann: () => { location.hash = `#/chat/${id}`; },
    manage: () => { location.hash = `#/chat/${id}/info`; },
    opengroup: (b) => { if (b.dataset.m === "1") location.hash = `#/chat/${b.dataset.id}`; else toast("You're not in this group. Ask one of its admins for an invite link.", "info", 4500); },
    link: () => {
      const linked = new Set((chat.groups || []).map((g) => g.id));
      const mine = [...state.chats.values()].filter((c) => c.type === "group" && c.admins.includes(me()) && !linked.has(c.id));
      if ((chat.groups || []).length >= 50) throw new AppError("A community can link up to 50 groups.");
      const s = openSheet(`<div class="list">${mine.map((c) => `<button class="row" data-g="${esc(c.id)}" data-n="${esc(c.name)}">${avatarHtml({ name: c.name, photo: c.photoURL, size: 40 })}<div class="row-main"><div class="row-title">${esc(c.name)}</div></div></button>`).join("") || "<p class='muted'>You don't administer any unlinked groups.</p>"}</div>`, { title: "Add group" });
      s.el.addEventListener("click", async (e) => { const b = e.target.closest("[data-g]"); if (!b) return; s.close(); try { await updateDoc(R.chat(id), { groups: arrayUnion({ id: b.dataset.g, name: b.dataset.n }) }); toast("Group added", "success"); } catch (ex) { handleError(ex, "link"); } });
    },
    unlink: async (b) => { const g = (chat.groups || []).find((x) => x.id === b.dataset.id); if (g && await confirmDialog({ title: "Remove group?", message: "The group itself is not deleted; it is just unlinked.", confirmText: "Remove", danger: true })) await updateDoc(R.chat(id), { groups: arrayRemove(g) }); }
  });
  return () => { unsub(); off(); };
}
