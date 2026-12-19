// Updates tab + 24-hour statuses.
// Privacy: the audience is computed at post time and stored on the status; Firestore rules only let
// users in `audience` read it. Expiry is filtered on the client; expired own statuses are deleted
// opportunistically (no scheduled backend exists on the Spark plan, so exact-time deletion is NOT guaranteed).
import {
  db, collection, query, where, orderBy, limit, onSnapshot, addDoc, getDocs, updateDoc, deleteDoc, doc,
  serverTimestamp, Timestamp, arrayUnion, arrayRemove
} from "./firebase.js";
import { state, me, on, emit, getUsers, peekUser, hydrateAvatars, isBlocked } from "./database.js";
import {
  esc, icon, avatarHtml, delegate, toast, handleError, AppError, tsMs, fmtListTime, fmtTime, fmtDateTime, openSheet, menuSheet,
  compressImage, pickImage, busy, emptyState, skeletonRows, confirmDialog
} from "./utils.js";
import { contactUids } from "./contacts.js";
import { setPriv } from "./users.js";
import { mountChannelsSection } from "./channels.js";

const DAY = 864e5;
export const sState = { byAuthor: new Map(), loaded: false };
const BGS = ["#0f766e", "#1d4ed8", "#7c3aed", "#be123c", "#b45309", "#0f172a", "#047857", "#9d174d"];

function normalize(d) {
  const x = d.data({ serverTimestamps: "estimate" });
  return { id: d.id, ...x, createdMs: tsMs(x.createdAt), expMs: Math.min(tsMs(x.expiresAt) || Infinity, tsMs(x.createdAt) + DAY), views: x.views || {} };
}
export function startStatuses(listeners) {
  if (state.config.features?.statuses === false) { sState.loaded = true; return; }
  const cutoff = Timestamp.fromMillis(Date.now() - DAY);
  const q = query(collection(db, "statuses"), where("audience", "array-contains", me()), where("createdAt", ">", cutoff), orderBy("createdAt", "desc"), limit(120));
  listeners.add(onSnapshot(q, (snap) => {
    const by = new Map();
    snap.docs.map(normalize).filter((s) => s.expMs > Date.now()).sort((a, b) => a.createdMs - b.createdMs).forEach((s) => { if (!by.has(s.authorId)) by.set(s.authorId, []); by.get(s.authorId).push(s); });
    sState.byAuthor = by; sState.loaded = true; emit("statuses");
  }, (e) => { sState.loaded = true; emit("statuses"); console.warn("statuses", e); }));
  // opportunistic cleanup of my own expired statuses
  getDocs(query(collection(db, "statuses"), where("audience", "array-contains", me()), where("createdAt", "<=", cutoff), orderBy("createdAt", "desc"), limit(30)))
    .then((s) => Promise.all(s.docs.filter((d) => d.data().authorId === me()).map((d) => deleteDoc(d.ref).catch(() => {}))))
    .catch(() => {});
}
export function computeAudience() {
  const p = state.priv.privacy; const contacts = contactUids(); let aud;
  if (p.statusAudience === "me") aud = [];
  else if (p.statusAudience === "selected") aud = p.statusList || [];
  else if (p.statusAudience === "except") aud = contacts.filter((u) => !(p.statusList || []).includes(u));
  else aud = contacts;
  return [...new Set([me(), ...aud.filter((u) => !isBlocked(u))])].slice(0, 500);
}
const audLabel = () => ({ contacts: "My contacts", selected: "Selected people", except: "My contacts except…", me: "Only me" }[state.priv.privacy.statusAudience] || "My contacts");

export async function postStatus({ type, text = "", image = "", bg = BGS[0] }) {
  const audience = computeAudience();
  await addDoc(collection(db, "statuses"), {
    authorId: me(), authorName: state.profile.name, authorUsername: state.profile.username, type, text, image, bg,
    createdAt: serverTimestamp(), expiresAt: Timestamp.fromMillis(Date.now() + DAY), audience, views: {}
  });
  return audience.length - 1;
}

function composer(kind) {
  let bg = BGS[0]; let image = "";
  const s = openSheet(`<div class="status-compose" id="sc" style="background:${bg}">${kind === "image" ? '<div id="sc-img" class="sc-img"><button class="btn ghost" data-a="pick">Choose a JPEG/WebP photo</button></div>' : ""}<textarea id="sc-t" maxlength="700" placeholder="${kind === "image" ? "Add a caption…" : "Type a status"}" rows="4"></textarea></div>
    ${kind === "text" ? `<div class="bg-row">${BGS.map((c) => `<button class="bg-dot" style="background:${c}" data-bg="${c}" aria-label="Background"></button>`).join("")}</div>` : ""}
    <p class="muted small-note">Visible to: <b>${esc(audLabel())}</b> · <a href="#/settings/privacy">change</a>. Disappears after 24 hours (client-enforced).</p>
    <div class="dlg-actions"><button class="btn primary block" data-a="post">Post status</button></div>`, { title: kind === "image" ? "Photo status" : "Text status" });
  const sc = s.el.querySelector("#sc");
  s.el.addEventListener("click", async (e) => {
    const bgb = e.target.closest("[data-bg]"); if (bgb) { bg = bgb.dataset.bg; sc.style.background = bg; return; }
    const a = e.target.closest("[data-a]")?.dataset.a;
    if (a === "pick") { const f = await pickImage(); if (!f) return; try { toast("Compressing…", "info", 1200); image = await compressImage(f, { maxDim: 720 }); s.el.querySelector("#sc-img").innerHTML = `<img src="${image}" alt="Preview">`; } catch (ex) { handleError(ex, "status image"); } }
    if (a === "post") {
      const btn = e.target.closest("[data-a]"); const text = s.el.querySelector("#sc-t").value.trim();
      await busy(btn, async () => {
        try {
          if (kind === "image" && !image) throw new AppError("Choose a photo first.");
          if (kind === "text" && !text) throw new AppError("Type something first.");
          if (state.config.features?.imageSharing === false && kind === "image") throw new AppError("Image sharing is disabled.");
          const n = await postStatus({ type: kind, text, image, bg });
          s.close(); toast(n ? `Status posted for ${n} ${n === 1 ? "person" : "people"}.` : "Status posted (only you can see it).", "success");
        } catch (ex) { handleError(ex, "post status"); }
      });
    }
  });
}

export function mountUpdates(container) {
  container.innerHTML = `<div class="page tab-page"><header class="topbar big"><h1>Updates</h1><div class="top-actions"><button class="icon-btn" data-action="search">${icon("search")}</button></div></header>
    <div class="page-body" id="ub"><div id="st">${skeletonRows(3)}</div><div id="chsec"></div></div></div>`;
  const st = container.querySelector("#st");
  async function draw() {
    if (!sState.loaded) return;
    const mine = sState.byAuthor.get(me()) || [];
    const others = [...sState.byAuthor.keys()].filter((u) => u !== me());
    await getUsers(others);
    const muted = state.priv.mutedStatus || [];
    const row = (uid) => {
      const list = sState.byAuthor.get(uid); const u = peekUser(uid); const unseen = list.some((s) => !s.views[me()]);
      return `<button class="row" data-action="view" data-uid="${esc(uid)}"><div class="ring ${unseen ? "unseen" : ""}">${avatarHtml({ name: u?.name || "?", uid, size: 48 })}</div><div class="row-main"><div class="row-title">${esc(u?.name || "…")}</div><div class="row-sub">${list.length} update${list.length > 1 ? "s" : ""} · ${fmtListTime(list[list.length - 1].createdMs)}</div></div></button>`;
    };
    const rec = others.filter((u) => !muted.includes(u)), mut = others.filter((u) => muted.includes(u));
    st.innerHTML = `
      <div class="row" ><button class="ring ${mine.length ? "mine" : ""}" data-action="${mine.length ? "viewme" : "text"}" aria-label="My status">${avatarHtml({ name: state.profile.name, uid: me(), photo: state.photo, size: 48 })}</button><div class="row-main" data-action="${mine.length ? "viewme" : "text"}"><div class="row-title">My status</div><div class="row-sub">${mine.length ? `${mine.length} update${mine.length > 1 ? "s" : ""} · tap to view` : "Share a text or photo update"}</div></div>
        <button class="icon-btn" data-action="text" aria-label="Text status">${icon("edit")}</button><button class="icon-btn" data-action="photo" aria-label="Photo status">${icon("camera")}</button></div>
      <div class="section-h">Recent updates</div>
      ${rec.map(row).join("") || `<p class="muted pad">No recent updates from the people you chat with.</p>`}
      ${mut.length ? `<div class="section-h">Muted updates</div>${mut.map(row).join("")}` : ""}`;
    hydrateAvatars(st);
  }
  draw();
  const offs = [on("statuses", draw), on("priv", draw)];
  const offCh = mountChannelsSection(container.querySelector("#chsec"));
  const off = delegate(container, {
    search: () => { location.hash = "#/search"; },
    text: () => { if (state.config.features?.statuses === false) return toast("Statuses are disabled by the app owner.", "info"); composer("text"); },
    photo: () => { if (state.config.features?.statuses === false) return toast("Statuses are disabled by the app owner.", "info"); composer("image"); },
    view: (b) => { location.hash = `#/status/${b.dataset.uid}`; },
    viewme: () => { location.hash = `#/status/${me()}`; }
  });
  return () => { offs.forEach((f) => f()); off(); offCh?.(); };
}

export function mountStatusViewer(container, { uid }) {
  const list = sState.byAuthor.get(uid) || []; let i = 0; let timer = null; let started = 0;
  if (!list.length) { container.innerHTML = `<div class="page"><header class="topbar"><button class="icon-btn" data-action="close">${icon("back")}</button></header>${emptyState("updates", "Nothing to show", "This status has expired or isn't shared with you.")}</div>`; return delegate(container, { close: () => history.back() }); }
  const mine = uid === me();
  getUsers([uid]);
  function show() {
    clearTimeout(timer);
    if (i >= list.length) return history.back();
    if (i < 0) i = 0;
    const s = list[i]; const u = peekUser(uid);
    if (!mine && !s.views[me()]) updateDoc(doc(db, "statuses", s.id), { [`views.${me()}`]: serverTimestamp() }).catch(() => {});
    container.innerHTML = `<div class="status-view" style="background:${s.type === "text" ? esc(s.bg || BGS[0]) : "#000"}">
      <div class="progress">${list.map((_, k) => `<span class="${k < i ? "done" : k === i ? "run" : ""}"><i style="animation-duration:${s.type === "image" ? 6 : 5}s"></i></span>`).join("")}</div>
      <header class="sv-head"><button class="icon-btn" data-action="close" aria-label="Close">${icon("x")}</button>${avatarHtml({ name: u?.name || "?", uid, size: 38 })}<div><b>${esc(mine ? "My status" : u?.name || "")}</b><small>${esc(fmtDateTime(s.createdMs))}</small></div>
        <span class="grow"></span>${mine ? `<button class="icon-btn" data-action="del" aria-label="Delete">${icon("trash")}</button>` : `<button class="icon-btn" data-action="smenu" aria-label="Options">${icon("more")}</button>`}</header>
      <div class="sv-body" data-action="tap">${s.type === "image" ? `<img src="${esc(s.image)}" alt="Status photo">` : ""}${s.text ? `<p class="${s.type === "text" ? "big" : "cap"}">${esc(s.text)}</p>` : ""}</div>
      ${mine ? `<button class="sv-views" data-action="viewers">${icon("eye", 18)} ${Object.keys(s.views).filter((k) => k !== me()).length}</button>` : ""}</div>`;
    hydrateAvatars(container);
    started = Date.now();
    timer = setTimeout(() => { i++; show(); }, s.type === "image" ? 6000 : 5000);
  }
  show();
  const off = delegate(container, {
    close: () => history.back(),
    tap: (_, e) => { const x = e.clientX / window.innerWidth; i += x < 0.3 ? -1 : 1; show(); },
    del: async () => { clearTimeout(timer); if (await confirmDialog({ title: "Delete this update?", message: "It will be removed for everyone.", confirmText: "Delete", danger: true })) { await deleteDoc(doc(db, "statuses", list[i].id)); toast("Status deleted", "success"); history.back(); } else show(); },
    viewers: async () => {
      clearTimeout(timer);
      const s = list[i]; const ids = Object.keys(s.views).filter((k) => k !== me()); const users = await getUsers(ids);
      const sh = openSheet(`<div class="list">${users.map((u) => `<div class="row">${avatarHtml({ name: u.name, uid: u.uid, size: 40 })}<div class="row-main"><div class="row-title">${esc(u.name)}</div><div class="row-sub">${esc(fmtDateTime(tsMs(s.views[u.uid])))}</div></div></div>`).join("") || "<p class='muted'>No views yet.</p>"}</div>`, { title: `Viewed by ${ids.length}` });
      hydrateAvatars(sh.el);
    },
    smenu: async () => {
      clearTimeout(timer);
      const muted = (state.priv.mutedStatus || []).includes(uid);
      const k = await menuSheet([{ key: "mute", icon: "mute", label: muted ? "Unmute updates" : "Mute updates" }, { key: "profile", icon: "user", label: "View profile" }]);
      if (k === "mute") { await setPriv({ mutedStatus: muted ? arrayRemove(uid) : arrayUnion(uid) }); toast(muted ? "Unmuted" : "Muted", "success"); history.back(); }
      else if (k === "profile") location.hash = `#/user/${uid}`; else show();
    }
  });
  return () => { clearTimeout(timer); off(); };
}
