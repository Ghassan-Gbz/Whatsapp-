// Search. IMPORTANT: Firestore has no full-text search. This module uses
//   (1) exact username lookup via usernames/{name},
//   (2) case-insensitive PREFIX range queries on `username` and `nameLower`,
//   (3) client-side substring filtering of data the user already has (own chats, loaded channels).
// Prefix queries are NOT full-text search: "ali" finds "alice" but "lice" will not.
import { db, collection, query, where, orderBy, limit, getDocs, getDocs as _g } from "./firebase.js";
import { state, me, cacheUser, hydrateAvatars, getUsers } from "./database.js";
import { lookupUsername } from "./usernames.js";
import { esc, icon, avatarHtml, debounce, delegate, emptyState, skeletonRows, tsMs, handleError } from "./utils.js";
import { chatDisplay, peerOf } from "./chats.js";

export async function searchPeople(raw, max = 12) {
  const q = String(raw || "").trim().toLowerCase().replace(/^@/, "");
  if (q.length < 2) return [];
  const out = new Map();
  const add = (uid, d) => { if (uid && uid !== me() && !out.has(uid)) { const u = { uid, ...d, createdMs: tsMs(d.createdAt) }; cacheUser(uid, u); out.set(uid, u); } };
  const exactUid = await lookupUsername(q).catch(() => null);
  if (exactUid && exactUid !== me()) { const [u] = await getUsers([exactUid]); if (u && !u.deleted) out.set(exactUid, { ...u, exact: true }); }
  const range = (field) => getDocs(query(collection(db, "users"), where(field, ">=", q), where(field, "<=", q + "\uf8ff"), orderBy(field), limit(max)));
  const [a, b] = await Promise.all([range("username"), range("nameLower")]);
  [...a.docs, ...b.docs].forEach((d) => add(d.id, d.data()));
  return [...out.values()].filter((u) => !u.restricted).slice(0, max);
}
export const personRow = (u, action = "open") => `
  <button class="row person-row" data-action="${action}" data-uid="${esc(u.uid)}">
    ${avatarHtml({ name: u.name, uid: u.uid, size: 46 })}
    <div class="row-main"><div class="row-title">${esc(u.name)}</div><div class="row-sub">@${esc(u.username)}</div></div>${icon("chevron", 18)}
  </button>`;

export function mountSearch(container) {
  container.innerHTML = `
    <div class="page"><header class="topbar"><button class="icon-btn" data-action="back">${icon("back")}</button>
      <div class="searchbar flex"><input id="gq" type="search" placeholder="Search people, groups, channels" autofocus aria-label="Search"></div></header>
      <div class="page-body" id="res">${emptyState("search", "Search GBZ Chat", "Type at least 2 characters. People are found by username or name prefix; groups and channels are searched among those available to you.")}</div></div>`;
  const res = container.querySelector("#res"); let seq = 0;
  const run = debounce(async () => {
    const q = container.querySelector("#gq").value.trim(); const my = ++seq;
    if (q.length < 2) { res.innerHTML = emptyState("search", "Search GBZ Chat", "Type at least 2 characters."); return; }
    res.innerHTML = skeletonRows(3);
    try {
      const ql = q.toLowerCase();
      const [people, ch] = await Promise.all([searchPeople(q), import("./channels.js").then((m) => m.listChannels())]);
      if (my !== seq) return;
      const groups = [...state.chats.values()].filter((c) => (c.type === "group" || c.type === "community") && (c.name || "").toLowerCase().includes(ql));
      const chans = ch.filter((c) => (c.name || "").toLowerCase().includes(ql) || (c.description || "").toLowerCase().includes(ql));
      res.innerHTML = [
        people.length ? `<div class="section-h">People</div>${people.map((u) => personRow(u)).join("")}` : "",
        groups.length ? `<div class="section-h">Your groups & communities</div>${groups.map((g) => `<a class="row" href="#/chat/${esc(g.id)}">${avatarHtml({ name: g.name, photo: g.photoURL, size: 46 })}<div class="row-main"><div class="row-title">${esc(g.name)}</div><div class="row-sub">${g.members.length} members</div></div></a>`).join("")}` : "",
        chans.length ? `<div class="section-h">Channels</div>${chans.map((c) => `<a class="row" href="#/channel/${esc(c.id)}">${avatarHtml({ name: c.name, photo: c.photoURL, size: 46 })}<div class="row-main"><div class="row-title">${esc(c.name)}</div><div class="row-sub">${esc(c.description || "Official channel")}</div></div></a>`).join("")}` : "",
      ].join("") || emptyState("search", "No results", "No one matched. Check the exact username, or try the start of a name.");
      hydrateAvatars(res);
    } catch (e) { handleError(e, "search"); }
  }, 350);
  container.addEventListener("input", (e) => { if (e.target.id === "gq") run(); });
  const off = delegate(container, { back: () => history.back(), open: (b) => { location.hash = `#/user/${b.dataset.uid}`; } });
  return () => { run.cancel(); off(); };
}
