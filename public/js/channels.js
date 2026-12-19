// Official channels (collection: channels/{cid}, posts in channels/{cid}/posts/{pid}).
// Only the verified owner can create/edit channels (rules). The owner may delegate posting via `admins`.
import {
  db, collection, doc, query, orderBy, limit, startAfter, getDocs, getDoc, setDoc, addDoc, updateDoc, deleteDoc,
  serverTimestamp, increment, getCountFromServer
} from "./firebase.js";
import { state, me, hydrateAvatars, looksLikeOwner } from "./database.js";
import {
  esc, icon, avatarHtml, delegate, toast, handleError, AppError, tsMs, fmtDateTime, compressImage, pickImage, busy,
  emptyState, skeletonRows, confirmDialog, formatText
} from "./utils.js";

let cache = { at: 0, list: [] };
export async function listChannels(force = false) {
  if (!force && Date.now() - cache.at < 60000) return cache.list;
  if (state.config.features?.channels === false) return [];
  const s = await getDocs(query(collection(db, "channels"), limit(60)));
  cache = { at: Date.now(), list: s.docs.map((d) => ({ id: d.id, ...d.data() })) };
  return cache.list;
}
export const invalidateChannels = () => { cache.at = 0; };
const followRef = (cid) => doc(db, "channels", cid, "followers", me());
export async function isFollowing(cid) { try { return (await getDoc(followRef(cid))).exists(); } catch { return false; } }
export const follow = (cid) => setDoc(followRef(cid), { createdAt: serverTimestamp() });
export const unfollow = (cid) => deleteDoc(followRef(cid));
export const canPostIn = (ch) => state.owner || (ch.admins || []).includes(me());

// Owner-only management helpers (rules enforce).
export async function saveChannel(cid, { name, description, photoURL, admins }) {
  const ref = cid ? doc(db, "channels", cid) : doc(collection(db, "channels"));
  const base = { name: name.trim(), description: (description || "").trim(), photoURL: photoURL || "", official: true, admins: admins || [], ownerId: me() };
  if (!cid) base.createdAt = serverTimestamp();
  await setDoc(ref, base, { merge: true }); invalidateChannels(); return ref.id;
}
export async function removeChannel(cid) { await deleteDoc(doc(db, "channels", cid)); invalidateChannels(); }

export function mountChannelsSection(el) {
  if (state.config.features?.channels === false) { el.innerHTML = ""; return () => {}; }
  el.innerHTML = `<div class="section-h">Channels</div><div id="chl">${skeletonRows(2)}</div>`;
  let dead = false;
  (async () => {
    try {
      const list = await listChannels(); const f = await Promise.all(list.map((c) => isFollowing(c.id)));
      if (dead) return;
      el.querySelector("#chl").innerHTML = list.length ? list.map((c, i) => `<div class="row"><a class="row-link" href="#/channel/${esc(c.id)}">${avatarHtml({ name: c.name, photo: c.photoURL, size: 46 })}<div class="row-main"><div class="row-title">${esc(c.name)} <span class="verified" title="Official channel">${icon("check", 12)}</span></div><div class="row-sub">${esc(c.description || "Official channel")}</div></div></a><button class="btn small ${f[i] ? "ghost" : "primary"}" data-ch="${esc(c.id)}" data-f="${f[i] ? 1 : 0}">${f[i] ? "Following" : "Follow"}</button></div>`).join("") : '<p class="muted pad">No official channels have been published yet.</p>';
    } catch (e) { if (!dead) el.querySelector("#chl").innerHTML = '<p class="muted pad">Channels couldn\'t be loaded.</p>'; }
  })();
  const h = async (e) => {
    const b = e.target.closest("[data-ch]"); if (!b) return;
    await busy(b, async () => { try { if (b.dataset.f === "1") await unfollow(b.dataset.ch); else await follow(b.dataset.ch); const on_ = b.dataset.f !== "1"; b.dataset.f = on_ ? 1 : 0; b.textContent = on_ ? "Following" : "Follow"; b.className = `btn small ${on_ ? "ghost" : "primary"}`; } catch (ex) { handleError(ex, "follow"); } });
  };
  el.addEventListener("click", h);
  return () => { dead = true; el.removeEventListener("click", h); };
}

export async function mountChannel(container, { cid }) {
  container.innerHTML = `<div class="page"><header class="topbar"><button class="icon-btn" data-action="back">${icon("back")}</button><h1>Channel</h1></header><div class="page-body" id="cb">${skeletonRows(3)}</div></div>`;
  const body = container.querySelector("#cb");
  let ch; try { const s = await getDoc(doc(db, "channels", cid)); ch = s.exists() ? { id: s.id, ...s.data() } : null; } catch (e) { ch = null; }
  if (!ch) { body.innerHTML = emptyState("megaphone", "Channel not found", "It may have been removed."); return delegate(container, { back: () => history.back() }); }
  let following = await isFollowing(cid); let count = "…"; let cursor = null; let hasMore = true; const posts = new Map(); let observer = null;
  const seen = new Set(JSON.parse(sessionStorage.getItem("gbz.chview") || "[]"));
  getCountFromServer(collection(db, "channels", cid, "followers")).then((r) => { count = r.data().count; head(); }).catch(() => { count = "?"; head(); });
  const canPost = canPostIn(ch);
  body.innerHTML = `<div id="chead"></div>${canPost ? `<div class="card post-box"><textarea class="input" id="pt" rows="2" maxlength="2000" placeholder="Write an update…"></textarea><div class="row-actions"><button class="icon-btn" data-action="pimg" aria-label="Attach image">${icon("image")}</button><span id="pimgn" class="muted"></span><span class="grow"></span><button class="btn primary small" data-action="post">Post</button></div></div>` : ""}<div id="posts"></div><button class="btn ghost block" id="more" data-action="more" hidden>Load older posts</button>`;
  function head() {
    body.querySelector("#chead").innerHTML = `<div class="profile-hero">${avatarHtml({ name: ch.name, photo: ch.photoURL, size: 96 })}<h2>${esc(ch.name)} <span class="verified">${icon("check", 14)}</span></h2><div class="muted">Official channel · ${count} follower${count === 1 ? "" : "s"}</div>${ch.description ? `<p class="desc">${esc(ch.description)}</p>` : ""}<button class="btn ${following ? "ghost" : "primary"}" data-action="follow">${following ? "Following" : "Follow"}</button></div>`;
  }
  head();
  const list = body.querySelector("#posts"); let pendingImg = "";
  function drawPosts() {
    const arr = [...posts.values()].sort((a, b) => b.ms - a.ms);
    list.innerHTML = arr.map((p) => `<article class="post" data-pid="${esc(p.id)}">${p.image ? `<img class="m-img" src="${esc(p.image)}" alt="Post image" loading="lazy">` : ""}${p.text ? `<div class="txt">${formatText(p.text, { mentions: false })}</div>` : ""}<div class="meta"><span>${fmtDateTime(p.ms)}</span><span>${icon("eye", 13)} ${p.views || 0}</span>${canPost ? `<button class="icon-btn tiny" data-action="delpost" data-pid="${esc(p.id)}" aria-label="Delete post">${icon("trash", 14)}</button>` : ""}</div></article>`).join("") || emptyState("megaphone", "No posts yet", "Updates from this channel will appear here.");
    body.querySelector("#more").hidden = !hasMore || !arr.length;
    observe();
  }
  function observe() {
    observer?.disconnect();
    if (!("IntersectionObserver" in window)) return;
    observer = new IntersectionObserver((es) => es.forEach((en) => {
      if (!en.isIntersecting) return; const pid = en.target.dataset.pid; observer.unobserve(en.target);
      if (seen.has(pid) || state.owner) return; seen.add(pid); sessionStorage.setItem("gbz.chview", JSON.stringify([...seen]));
      updateDoc(doc(db, "channels", cid, "posts", pid), { views: increment(1) }).then(() => { const p = posts.get(pid); if (p) p.views = (p.views || 0) + 1; }).catch(() => {});
    }), { threshold: 0.6 });
    list.querySelectorAll(".post").forEach((n) => observer.observe(n));
  }
  async function load() {
    try {
      const q = cursor ? query(collection(db, "channels", cid, "posts"), orderBy("createdAt", "desc"), startAfter(cursor), limit(15)) : query(collection(db, "channels", cid, "posts"), orderBy("createdAt", "desc"), limit(15));
      const s = await getDocs(q); s.docs.forEach((d) => posts.set(d.id, { id: d.id, ...d.data({ serverTimestamps: "estimate" }), ms: tsMs(d.data({ serverTimestamps: "estimate" }).createdAt) }));
      if (s.docs.length) cursor = s.docs[s.docs.length - 1]; hasMore = s.docs.length >= 15; drawPosts(); hydrateAvatars(body);
    } catch (e) { handleError(e, "posts"); }
  }
  load();
  const off = delegate(container, {
    back: () => history.back(),
    follow: (b) => busy(b, async () => { if (following) { await unfollow(cid); count = typeof count === "number" ? count - 1 : count; } else { await follow(cid); count = typeof count === "number" ? count + 1 : count; } following = !following; head(); }),
    more: load,
    pimg: async () => { const f = await pickImage(); if (!f) return; try { pendingImg = await compressImage(f, { maxDim: 720 }); body.querySelector("#pimgn").textContent = "Image attached ✓"; } catch (e) { handleError(e, "image"); } },
    post: (b) => busy(b, async () => {
      const text = body.querySelector("#pt").value.trim(); if (!text && !pendingImg) throw new AppError("Write something or attach an image.");
      await addDoc(collection(db, "channels", cid, "posts"), { text, image: pendingImg, authorId: me(), createdAt: serverTimestamp(), views: 0 });
      body.querySelector("#pt").value = ""; pendingImg = ""; body.querySelector("#pimgn").textContent = ""; cursor = null; posts.clear(); await load(); toast("Posted", "success");
    }),
    delpost: async (b) => { if (await confirmDialog({ title: "Delete post?", message: "This removes it for all followers.", confirmText: "Delete", danger: true })) { await deleteDoc(doc(db, "channels", cid, "posts", b.dataset.pid)); posts.delete(b.dataset.pid); drawPosts(); } }
  });
  return () => { observer?.disconnect(); off(); };
}
