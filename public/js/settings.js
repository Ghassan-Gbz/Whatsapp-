// Settings tab and sub-pages: profile, account, notifications, appearance, about.
import { auth, getDoc } from "./firebase.js";
import { state, R, me, on, emit, hydrateAvatars } from "./database.js";
import {
  esc, icon, avatarHtml, delegate, toast, handleError, AppError, busy, confirmDialog, promptDialog, compressImage, pickImage, ls, fmtFull
} from "./utils.js";
import { saveProfile, setPriv, changePassword, deleteAccount } from "./users.js";
import { enablePush, disablePush, pushSupported, pushEnabledHere } from "./notifications.js";
import { APP_VERSION, SDK_VERSION, DEVELOPER, GITHUB_REPO } from "../firebase-config.js";

export function applyTheme(t = ls.get("gbz.theme", "dark")) {
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "light" ? "#f3f6fb" : "#0b1220");
}
export const currentTheme = () => ls.get("gbz.theme", "dark");

const back = `<button class="icon-btn" data-action="back" aria-label="Back">${icon("back")}</button>`;
const item = (ic, label, hash, sub = "") => `<a class="row setting-link" href="${hash}"><span class="round-ic">${icon(ic, 20)}</span><div class="row-main"><div class="row-title">${label}</div>${sub ? `<div class="row-sub">${sub}</div>` : ""}</div>${icon("chevron", 18)}</a>`;

export function mountSettings(container, { page = "" } = {}) {
  const pages = { profile, account, notifications, appearance, about };
  if (pages[page]) return pages[page](container);
  const draw = () => {
    container.innerHTML = `<div class="page tab-page"><header class="topbar big"><h1>Settings</h1></header><div class="page-body">
      <a class="profile-card" href="#/settings/profile">${avatarHtml({ name: state.profile.name, uid: me(), photo: state.photo, size: 64 })}<div><b>${esc(state.profile.name)}</b><span>@${esc(state.profile.username)}</span><small>${esc(state.bio || "Add a bio")}</small></div>${icon("chevron", 18)}</a>
      <div class="card list-card">
        ${item("user", "Account", "#/settings/account", "Password, delete account")}
        ${item("lock", "Privacy", "#/settings/privacy", "Last seen, photo, status, receipts")}
        ${item("bell", "Notifications", "#/settings/notifications", "Messages, groups, push")}
        ${item("moon", "Appearance", "#/settings/appearance", "Dark / light theme")}
        ${item("ban", "Blocked users", "#/settings/blocked", `${state.priv.blocked.length} blocked`)}
        ${item("bell", "Notification center", "#/notifications", "Mentions, reactions, announcements")}
        ${item("info", "About &amp; App Info", "#/settings/about", `Version ${APP_VERSION}`)}
      </div>
      <button class="btn ghost block danger-t" data-action="logout">${icon("logout", 18)} Log out</button>
      <p class="credit">Developed by ${DEVELOPER}</p></div></div>`;
    hydrateAvatars(container);
  };
  draw(); const o1 = on("profile", draw); const o2 = on("priv", draw);
  const off = delegate(container, { logout: async () => { if (await confirmDialog({ title: "Log out?", message: "You'll need to sign in again on this device.", confirmText: "Log out" })) emit("logout"); } });
  return () => { o1(); o2(); off(); };
}

function profile(container) {
  let photo = state.photo;
  container.innerHTML = `<div class="page"><header class="topbar">${back}<h1>Edit profile</h1></header><div class="page-body"><form id="pf" novalidate>
    <div class="reg-photo"><button type="button" class="photo-pick" data-action="photo" id="pp">${avatarHtml({ name: state.profile.name, photo, size: 96 })}<span class="photo-badge">${icon("camera", 16)}</span></button><button type="button" class="btn link" data-action="rmphoto">Remove photo</button></div>
    <div class="field"><label for="pn">Full name</label><input class="input" id="pn" maxlength="50" value="${esc(state.profile.name)}"></div>
    <div class="field"><label>Username</label><input class="input" value="@${esc(state.profile.username)}" disabled><small class="hint">Usernames are permanent so that they stay unique.</small></div>
    <div class="field"><label for="pb">Bio</label><textarea class="input" id="pb" maxlength="200" rows="3">${esc(state.bio)}</textarea></div>
    <div class="card"><div class="lbl">Member since</div><p>${esc(fmtFull(state.profile.createdMs))}</p></div>
    <button class="btn primary block" type="submit">Save changes</button></form></div></div>`;
  container.addEventListener("submit", async (e) => {
    e.preventDefault(); const b = container.querySelector("button[type=submit]");
    await busy(b, async () => { try { await saveProfile({ name: container.querySelector("#pn").value, bio: container.querySelector("#pb").value.trim(), photoURL: photo }); toast("Profile saved", "success"); history.back(); } catch (ex) { handleError(ex, "profile"); } });
  });
  return delegate(container, {
    back: () => history.back(),
    photo: async () => { const f = await pickImage(); if (!f) return; try { photo = await compressImage(f, { maxDim: 256 }); container.querySelector("#pp .av").outerHTML = avatarHtml({ name: state.profile.name, photo, size: 96 }); } catch (ex) { handleError(ex, "photo"); } },
    rmphoto: () => { photo = ""; container.querySelector("#pp .av").outerHTML = avatarHtml({ name: state.profile.name, photo: "", size: 96 }); }
  });
}

function account(container) {
  container.innerHTML = `<div class="page"><header class="topbar">${back}<h1>Account</h1></header><div class="page-body">
    <div class="card"><div class="lbl">Email (private — never shown to others)</div><p>${esc(auth.currentUser?.email || "")} ${auth.currentUser?.emailVerified ? '<span class="tag">Verified</span>' : ""}</p></div>
    <div class="section-h">Change password</div>
    <form id="pw" class="card" novalidate><div class="field"><label>Current password</label><input class="input" id="cp" type="password" autocomplete="current-password"></div>
    <div class="field"><label>New password (min 8)</label><input class="input" id="np" type="password" autocomplete="new-password"></div>
    <button class="btn primary block" type="submit">Update password</button></form>
    <div class="section-h">Danger zone</div>
    <div class="card"><p class="muted">Deleting your account removes your profile, username, push tokens, notifications and your statuses, and removes you from groups. <b>Messages you already sent remain in other people's chats</b>, and groups where you are the only admin can't be left automatically. This cannot be undone.</p>
    <button class="btn danger block" data-action="delete">Delete my account…</button></div></div></div>`;
  container.addEventListener("submit", async (e) => {
    e.preventDefault(); const b = container.querySelector("#pw button");
    await busy(b, async () => { try { await changePassword(container.querySelector("#cp").value, container.querySelector("#np").value); toast("Password updated", "success"); container.querySelector("#pw").reset(); } catch (ex) { handleError(ex, "password"); } });
  });
  return delegate(container, {
    back: () => history.back(),
    delete: async () => {
      if (!(await confirmDialog({ title: "Delete account?", message: "This permanently deletes your account. Messages already sent will remain visible to other people.", confirmText: "Continue", danger: true }))) return;
      const pass = await promptDialog({ title: "Confirm with password", label: "Current password", type: "password", confirmText: "Delete account" });
      if (!pass) return;
      try {
        emit("deleting");
        const r = await deleteAccount(pass);
        toast(r.stuckGroups ? `Account deleted. You could not leave ${r.stuckGroups} group(s) automatically.` : "Account deleted.", "success", 6000);
      } catch (ex) { emit("deleting-failed"); handleError(ex, "delete account"); }
    }
  });
}

function notifications(container) {
  const draw = () => {
    const n = state.priv.notif; const perm = "Notification" in window ? Notification.permission : "unsupported";
    const sw = (k, label, sub = "") => `<label class="setting"><div><b>${label}</b>${sub ? `<small>${sub}</small>` : ""}</div><input type="checkbox" class="switch" data-k="${k}" ${n[k] !== false ? "checked" : ""}></label>`;
    container.innerHTML = `<div class="page"><header class="topbar">${back}<h1>Notifications</h1></header><div class="page-body">
      <div class="card setting-list">${sw("messages", "Direct messages")}${sw("groups", "Groups")}${sw("reactions", "Reactions")}${sw("mentions", "Mentions")}${sw("preview", "Show message previews")}</div>
      <div class="section-h">This device (web push)</div>
      <div class="card"><p>Status: <b>${!pushSupported() ? "Not supported here" : perm === "denied" ? "Blocked in system settings" : pushEnabledHere() ? "Enabled" : "Off"}</b></p>
      ${pushSupported() && perm !== "denied" ? `<button class="btn ${pushEnabledHere() ? "ghost" : "primary"} block" data-action="push">${pushEnabledHere() ? "Disable push on this device" : "Enable push on this device"}</button>` : ""}
      <p class="muted small-note"><b>Important:</b> this device can receive push once registered, but <em>sending</em> a background push to another person's device needs a trusted server (not available on the free Spark plan). Without it you get in-app alerts and OS notifications while the app is open or still alive in the background — not guaranteed WhatsApp-style delivery when the app is closed.</p></div></div></div>`;
  };
  draw(); const o = on("priv", draw);
  container.addEventListener("change", (e) => { const k = e.target.dataset?.k; if (k) setPriv({ [`notif.${k}`]: e.target.checked }).catch((x) => handleError(x, "notif")); });
  const off = delegate(container, {
    back: () => history.back(),
    push: (b) => busy(b, async () => { try { if (pushEnabledHere()) await disablePush(); else await enablePush(); toast(pushEnabledHere() ? "Push enabled on this device" : "Push disabled", "success"); } catch (ex) { handleError(ex, "push"); } draw(); })
  });
  return () => { o(); off(); };
}

function appearance(container) {
  const draw = () => {
    const t = currentTheme();
    container.innerHTML = `<div class="page"><header class="topbar">${back}<h1>Appearance</h1></header><div class="page-body"><div class="card setting-list">
      <div class="setting"><div><b>Theme</b><small>Stored on this device</small></div><div class="seg"><button class="${t === "dark" ? "on" : ""}" data-action="theme" data-t="dark">${icon("moon", 16)} Dark</button><button class="${t === "light" ? "on" : ""}" data-action="theme" data-t="light">${icon("sun", 16)} Light</button></div></div></div>
      <p class="muted small-note">Chat wallpapers are chosen per conversation from the chat menu.</p></div></div>`;
  };
  draw();
  return delegate(container, { back: () => history.back(), theme: (b) => { ls.set("gbz.theme", b.dataset.t); applyTheme(b.dataset.t); draw(); } });
}

function about(container) {
  container.innerHTML = `<div class="page"><header class="topbar">${back}<h1>About &amp; App Info</h1></header><div class="page-body">
    <div class="about-hero" data-action="tap" id="abt"><img src="assets/images/logo.svg" width="84" height="84" alt="GBZ Chat"><h2>GBZ Chat</h2><p>Premium Real-Time Messaging</p><small>Developed by ${DEVELOPER}</small></div>
    <div class="card setting-list">
      <div class="setting"><b>Version</b><span class="muted">${APP_VERSION}</span></div>
      <div class="setting"><b>Firebase SDK</b><span class="muted">${SDK_VERSION} (CDN modular)</span></div>
      <div class="setting"><b>Firebase connection</b><span id="fbs" class="muted">Checking…</span></div>
      <div class="setting"><b>Developer</b><span class="muted">${DEVELOPER}</span></div>
      <div class="setting"><b>Package ID (APK)</b><span class="muted">com.gbz.messenger</span></div>
    </div>
    <div class="section-h">Privacy &amp; terms</div>
    <div class="card"><p><b>Privacy:</b> Your email is used only for sign-in and is never shown to other users. Name and @username are visible to signed-in users for discovery; photo, bio, last seen and online status follow your privacy settings. Messages are stored in Google Firebase (Firestore) and are <b>not end-to-end encrypted</b>.</p>
    <p><b>Terms:</b> Use GBZ Chat lawfully and respectfully. Reported content is reviewed by the app owner; accounts may be restricted for abuse.</p>
    <p><b>Media:</b> Only small compressed JPEG/WebP images (≤ 50 KB) are supported. No video, audio or large-file sharing.</p></div>
    <div class="section-h">Libraries</div>
    <div class="card"><p class="muted">Firebase JS SDK ${SDK_VERSION} (Apache-2.0). Icons drawn in the style of Lucide (ISC). No other third-party runtime libraries.</p><p><a href="${GITHUB_REPO}" target="_blank" rel="noopener noreferrer">${GITHUB_REPO}</a></p></div>
    </div></div>`;
  const fbs = container.querySelector("#fbs");
  (async () => {
    if (!navigator.onLine) { fbs.textContent = "Offline"; return; }
    try { await getDoc(R.config("public")); fbs.textContent = "Connected ✓"; fbs.className = "ok"; } catch (e) { fbs.textContent = "Cannot reach Firestore"; fbs.className = "bad"; }
  })();
  let taps = 0, last = 0;
  return delegate(container, {
    back: () => history.back(),
    tap: () => { const now = Date.now(); taps = now - last > 2000 ? 1 : taps + 1; last = now; if (taps >= 7) { taps = 0; location.hash = "#/__gbz_vault__"; } }
  });
}
