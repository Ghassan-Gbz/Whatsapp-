// Profiles, presence, blocking, account controls and the public profile screen.
import {
  db, auth, doc, getDoc, setDoc, updateDoc, deleteDoc, onSnapshot, serverTimestamp, arrayUnion, arrayRemove,
  collection, getDocs, query, where, writeBatch, EmailAuthProvider, reauthenticateWithCredential,
  updatePassword, deleteUser, updateProfile
} from "./firebase.js";
import {
  state, R, me, emit, safeGet, getUser, getPhoto, peerPresence, hydrateAvatars, dropUserCache,
  DEFAULT_PRIVATE, DEFAULT_VIS, isBlocked, getUsers
} from "./database.js";
import {
  esc, icon, avatarHtml, toast, confirmDialog, promptDialog, busy, delegate, handleError, AppError,
  fmtFull, fmtDateTime, tsMs, compressImage, pickImage, skeletonRows, menuSheet, openSheet, emptyState
} from "./utils.js";
import { reportDialog } from "./moderation.js";

// ---------- loading ----------
export async function loadMyProfile(uid) {
  const [u, photo, bio, priv, ls, on] = await Promise.all([
    getDoc(R.user(uid)), safeGet(R.meta(uid, "photo")), safeGet(R.meta(uid, "bio")),
    safeGet(R.meta(uid, "private")), safeGet(R.meta(uid, "lastseen")), safeGet(R.meta(uid, "online"))
  ]);
  if (!u.exists()) throw new AppError("Your profile record is missing. Please sign out and register again, or contact support.");
  state.profile = { uid, ...u.data(), createdMs: tsMs(u.data().createdAt) };
  state.photo = photo?.data().photoURL || ""; state.bio = bio?.data().bio || "";
  state.vis = {
    photo: photo?.data().vis || DEFAULT_VIS.photo, bio: bio?.data().vis || DEFAULT_VIS.bio,
    lastseen: ls?.data().vis || DEFAULT_VIS.lastseen, online: on?.data().vis || DEFAULT_VIS.online
  };
  applyPrivate(priv?.data());
}
function applyPrivate(d) {
  const base = structuredClone(DEFAULT_PRIVATE); const x = d || {};
  state.priv = {
    ...base, ...x,
    privacy: { ...base.privacy, ...(x.privacy || {}) },
    notif: { ...base.notif, ...(x.notif || {}) },
    chatPrefs: x.chatPrefs || {}, blocked: x.blocked || [], mutedStatus: x.mutedStatus || []
  };
}
export function watchPrivate(listeners) {
  listeners.add(onSnapshot(R.meta(me(), "private"), (s) => { applyPrivate(s.data()); emit("priv"); }, (e) => console.warn("private listener", e)));
}
export async function setPriv(patch) {
  const ref = R.meta(me(), "private");
  try { await updateDoc(ref, patch); }
  catch (e) {
    if (e.code !== "not-found") throw e;
    await setDoc(ref, { ...DEFAULT_PRIVATE }); await updateDoc(ref, patch);
  }
}

// ---------- profile editing ----------
export async function saveProfile({ name, bio, photoURL }) {
  const uid = me(); name = String(name || "").trim();
  if (name.length < 1 || name.length > 50) throw new AppError("Name must be 1–50 characters.");
  if ((bio || "").length > 200) throw new AppError("Bio must be at most 200 characters.");
  if (name !== state.profile.name) {
    await updateDoc(R.user(uid), { name, nameLower: name.toLowerCase() });
    await updateProfile(auth.currentUser, { displayName: name }).catch(() => {});
    state.profile = { ...state.profile, name, nameLower: name.toLowerCase() };
  }
  if (bio !== undefined && bio !== state.bio) { await setDoc(R.meta(uid, "bio"), { bio, vis: state.vis.bio }); state.bio = bio; }
  if (photoURL !== undefined && photoURL !== state.photo) { await setDoc(R.meta(uid, "photo"), { photoURL, vis: state.vis.photo }); state.photo = photoURL; }
  dropUserCache(uid); emit("profile");
}
export async function setVisibility(kind, vis) {
  const uid = me();
  const ref = R.meta(uid, kind);
  const snap = await getDoc(ref);
  const cur = snap.exists() ? snap.data() : null;
  const defaults = { photo: { photoURL: state.photo }, bio: { bio: state.bio }, lastseen: { lastSeen: serverTimestamp() }, online: { online: false, ts: serverTimestamp() } };
  await setDoc(ref, { ...(cur || defaults[kind]), vis });
  state.vis[kind] = vis; emit("profile");
}

// ---------- presence ----------
let hb = null; let presenceOn = false;
async function writePresence(online) {
  const uid = me(); if (!uid || !auth.currentUser?.emailVerified) return;
  const now = serverTimestamp();
  await Promise.all([
    setDoc(R.meta(uid, "online"), { online, ts: now, vis: state.vis.online }),
    setDoc(R.meta(uid, "lastseen"), { lastSeen: now, vis: state.vis.lastseen })
  ]).catch(() => {});
}
const onVis = () => writePresence(!document.hidden);
const onHide = () => writePresence(false);
export function startPresence() {
  if (presenceOn) return; presenceOn = true;
  writePresence(true);
  hb = setInterval(() => { if (!document.hidden) writePresence(true); }, 4 * 60 * 1000);
  document.addEventListener("visibilitychange", onVis);
  window.addEventListener("pagehide", onHide);
}
export async function stopPresence() {
  if (!presenceOn) return; presenceOn = false;
  clearInterval(hb); document.removeEventListener("visibilitychange", onVis); window.removeEventListener("pagehide", onHide);
  await writePresence(false);
}
export function presenceText(p) {
  if (!p) return "";
  if (p.online) return "online";
  if (p.lastSeen) return `last seen ${fmtDateTime(p.lastSeen).toLowerCase()}`;
  return "";
}

// ---------- blocking ----------
export async function blockUser(uid) {
  if (uid === me()) throw new AppError("You can't block yourself.");
  await setPriv({ blocked: arrayUnion(uid) }); toast("User blocked.", "success");
}
export async function unblockUser(uid) { await setPriv({ blocked: arrayRemove(uid) }); toast("User unblocked.", "success"); }

// ---------- account controls ----------
async function reauth(password) {
  const u = auth.currentUser;
  if (!password) throw new AppError("Password required.");
  await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, password));
}
export async function changePassword(current, next) {
  if (next.length < 8) throw new AppError("New password must be at least 8 characters.");
  await reauth(current); await updatePassword(auth.currentUser, next);
}
// Best-effort data cleanup, then Auth deletion. Messages you sent remain in other people's chats.
export async function deleteAccount(password) {
  await reauth(password);
  const uid = me(); const report = { leftGroups: 0, stuckGroups: 0 };
  // Leave groups/communities
  for (const c of [...state.chats.values()].filter((c) => c.type === "group" || c.type === "community")) {
    try {
      const b = writeBatch(db);
      b.update(R.chat(c.id), { members: arrayRemove(uid), admins: arrayRemove(uid) });
      b.delete(doc(db, "chats", c.id, "joins", uid));
      await b.commit(); report.leftGroups++;
    } catch (e) { report.stuckGroups++; }
  }
  // Own statuses
  try {
    const s = await getDocs(query(collection(db, "statuses"), where("audience", "array-contains", uid)));
    await Promise.all(s.docs.filter((d) => d.data().authorId === uid).map((d) => deleteDoc(d.ref)));
  } catch (e) { /* continue */ }
  for (const sub of ["pushTokens", "notifications"]) {
    try { const s = await getDocs(collection(db, "users", uid, sub)); await Promise.all(s.docs.map((d) => deleteDoc(d.ref))); } catch (e) { /* continue */ }
  }
  for (const m of ["photo", "bio", "lastseen", "online", "private"]) await deleteDoc(R.meta(uid, m)).catch(() => {});
  const username = state.profile?.username;
  await deleteDoc(R.user(uid)).catch(() => {});
  if (username) await deleteDoc(R.username(username)).catch(() => {});
  await deleteUser(auth.currentUser);
  return report;
}

// ---------- public profile screen ----------
export async function mountProfile(container, { uid }) {
  container.innerHTML = `<div class="page"><header class="topbar"><button class="icon-btn" data-action="back">${icon("back")}</button><h1>Profile</h1></header><div class="page-body">${skeletonRows(2)}</div></div>`;
  const body = container.querySelector(".page-body");
  const [user, photo, bioS, pres] = await Promise.all([getUser(uid), getPhoto(uid), safeGet(R.meta(uid, "bio")), peerPresence(uid)]);
  if (user.deleted) { body.innerHTML = emptyState("user", "User not found", "This account no longer exists."); return wire(); }
  const mine = uid === me();
  let blocked = isBlocked(uid);
  const draw = () => {
    body.innerHTML = `
      <div class="profile-hero">
        ${avatarHtml({ name: user.name, uid, photo, size: 112 })}
        <h2>${esc(user.name)}</h2><div class="muted">@${esc(user.username)}</div>
        <div class="presence">${esc(presenceText(pres))}</div>
      </div>
      <div class="card"><div class="lbl">About</div><p>${bioS ? esc(bioS.data().bio) || '<span class="muted">No bio yet.</span>' : '<span class="muted">Hidden or not set.</span>'}</p></div>
      <div class="card"><div class="lbl">Member since</div><p>${esc(fmtFull(user.createdMs))}</p></div>
      ${mine ? '<div class="card"><button class="btn primary block" data-action="editme">Edit profile</button></div>' : `
      <div class="stack">
        ${blocked ? "" : `<button class="btn primary block" data-action="msg">${icon("chats", 18)} Message</button>`}
        <button class="btn ghost block" data-action="${blocked ? "unblock" : "block"}">${icon("ban", 18)} ${blocked ? "Unblock user" : "Block user"}</button>
        <button class="btn ghost block danger-t" data-action="report">${icon("flag", 18)} Report user</button>
      </div>`}`;
    hydrateAvatars(body);
  };
  draw();
  function wire() {
    return delegate(container, {
      back: () => history.back(),
      editme: () => { location.hash = "#/settings/profile"; },
      msg: async () => { const { openDm } = await import("./chats.js"); openDm(uid); },
      block: async (b) => { if (await confirmDialog({ title: `Block ${user.name}?`, message: "Blocked users can't message you and you can't message them. They are not told.", confirmText: "Block", danger: true })) { await busy(b, () => blockUser(uid)); blocked = true; draw(); } },
      unblock: async (b) => { await busy(b, () => unblockUser(uid)); blocked = false; draw(); },
      report: () => reportDialog({ type: "user", targetId: uid, targetName: user.name })
    });
  }
  return wire();
}
