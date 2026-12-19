// GBZ Chat — application bootstrap: auth state, session lifecycle, shell, hash router.
import { auth, onAuthStateChanged, signOut, getDoc, onSnapshot } from "./firebase.js";
import { state, R, me, on, emit, Listeners, DEFAULT_CONFIG, DEFAULT_PRIVATE, looksLikeOwner } from "./database.js";
import { $, esc, icon, toast, handleError, closeAllSheets, delegate, emptyState } from "./utils.js";
import { authFlags, mountAuth, mountVerify, mountBlocked } from "./auth.js";
import { loadMyProfile, watchPrivate, startPresence, stopPresence } from "./users.js";
import { startChats, mountChatsTab, totalUnread } from "./chats.js";
import { startNotifications, unreadNotifCount, refreshPushOnLogin, pushLogoutCleanup, mountNotifications } from "./notifications.js";
import { startStatuses, sState, mountUpdates, mountStatusViewer } from "./statuses.js";
import { applyTheme } from "./settings.js";

window.__gbzBooted = true;
const root = $("#root");
let session = null;            // { uid, listeners }
let routeCleanup = null; let navToken = 0; let cleanupAuth = null;
const sleepFor = (ms) => new Promise((r) => setTimeout(r, ms));

applyTheme();
function applyConfig(cfg) {
  state.config = { ...structuredClone(DEFAULT_CONFIG), ...cfg, features: { ...DEFAULT_CONFIG.features, ...(cfg?.features || {}) }, banner: { ...DEFAULT_CONFIG.banner, ...(cfg?.banner || {}) }, maintenance: { ...DEFAULT_CONFIG.maintenance, ...(cfg?.maintenance || {}) } };
  const accent = state.config.branding?.accent; if (/^#[0-9a-f]{6}$/i.test(accent || "")) document.documentElement.style.setProperty("--accent", accent);
  document.title = state.config.appName || "GBZ Chat";
}
async function loadPublicConfig() {
  try {
    const s = await Promise.race([getDoc(R.config("public")), sleepFor(5000).then(() => null)]);
    applyConfig(s?.exists() ? s.data() : {});
  } catch (e) { applyConfig({}); }
}

// ---------- service worker ----------
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./service-worker.js").catch((e) => console.warn("SW registration failed", e)));
  navigator.serviceWorker.addEventListener("message", (e) => { if (e.data?.type === "navigate") { const h = String(e.data.url).split("#")[1]; if (h) location.hash = "#" + h; } });
}

// ---------- network status ----------
function netBar() {
  let bar = $("#netbar");
  if (!bar) { bar = document.createElement("div"); bar.id = "netbar"; bar.setAttribute("role", "status"); document.body.appendChild(bar); }
  const up = navigator.onLine; bar.className = up ? "" : "show";
  bar.innerHTML = up ? "" : `${icon("wifioff", 16)} You're offline — messages will send when the connection returns.`;
  if (up && bar.dataset.was === "off") toast("Back online", "success", 1500);
  bar.dataset.was = up ? "on" : "off";
}
window.addEventListener("online", netBar); window.addEventListener("offline", netBar);
window.addEventListener("unhandledrejection", (e) => { e.preventDefault(); handleError(e.reason, "unhandled"); });

// ---------- routing ----------
const TAB_ROUTES = ["chats", "updates", "communities", "calls", "settings"];
const R_ = (pattern, tab, load) => ({ re: new RegExp("^" + pattern.replace(/:(\w+)/g, "([^/]+)") + "$"), keys: [...pattern.matchAll(/:(\w+)/g)].map((m) => m[1]), tab, load });
const routes = [
  R_("/chats", "chats", async (c) => mountChatsTab(c)),
  R_("/updates", "updates", async (c) => mountUpdates(c)),
  R_("/communities", "communities", async (c) => (await import("./communities.js")).mountCommunitiesTab(c)),
  R_("/calls", "calls", async (c) => (await import("./calls.js")).mountCalls(c)),
  R_("/settings", "settings", async (c) => (await import("./settings.js")).mountSettings(c)),
  R_("/settings/:page", null, async (c, p) => {
    if (p.page === "privacy") return (await import("./privacy.js")).mountPrivacy(c);
    if (p.page === "blocked") return (await import("./privacy.js")).mountBlocked(c);
    return (await import("./settings.js")).mountSettings(c, { page: p.page });
  }),
  R_("/chat/:id", null, async (c, p) => (await import("./messages.js")).mountChat(c, p)),
  R_("/chat/:id/info", null, async (c, p) => (await import("./groups.js")).mountGroupInfo(c, p)),
  R_("/user/:uid", null, async (c, p) => (await import("./users.js")).mountProfile(c, p)),
  R_("/new", null, async (c) => (await import("./contacts.js")).mountNewChat(c)),
  R_("/newgroup", null, async (c) => (await import("./groups.js")).mountNewGroup(c)),
  R_("/newcommunity", null, async (c) => (await import("./groups.js")).mountNewGroup(c, { community: true })),
  R_("/community/:id", null, async (c, p) => (await import("./communities.js")).mountCommunity(c, p)),
  R_("/channel/:cid", null, async (c, p) => (await import("./channels.js")).mountChannel(c, p)),
  R_("/status/:uid", null, async (c, p) => mountStatusViewer(c, p)),
  R_("/join/:code", null, async (c, p) => (await import("./groups.js")).mountJoin(c, p)),
  R_("/search", null, async (c) => (await import("./search.js")).mountSearch(c)),
  R_("/notifications", null, async (c) => mountNotifications(c)),
  R_("/__gbz_vault__", null, async (c) => (await import("./admin.js")).mountVault(c))
];

async function renderRoute() {
  if (!session) return;
  const shell = $("#shell"); const view = $("#view"); if (!shell) return;
  let path = (location.hash || "").replace(/^#/, "") || "/chats";
  if (!path.startsWith("/")) path = "/" + path;
  const hit = routes.map((r) => ({ r, m: r.re.exec(decodeURI(path.split("?")[0])) })).find((x) => x.m);
  if (!hit) { location.replace("#/chats"); return; }
  const token = ++navToken;
  closeAllSheets();
  try { routeCleanup?.(); } catch (e) { console.warn("cleanup", e); }
  routeCleanup = null;
  const params = Object.fromEntries(hit.r.keys.map((k, i) => [k, hit.m[i + 1]]));
  shell.dataset.tabs = hit.r.tab ? "1" : "0";
  $$tabs().forEach((b) => b.classList.toggle("active", b.dataset.tab === hit.r.tab));
  view.innerHTML = "";
  const host = document.createElement("div"); host.className = "route"; view.appendChild(host);
  try {
    const cleanup = await hit.r.load(host, params);
    if (token !== navToken) { typeof cleanup === "function" && cleanup(); return; }
    routeCleanup = typeof cleanup === "function" ? cleanup : null;
  } catch (e) {
    console.error("route error", e);
    if (token === navToken) host.innerHTML = `<div class="page">${emptyState("info", "Something went wrong", e.userMessage || e.message || "This screen failed to load.", '<button class="btn primary" onclick="location.hash=\'#/chats\'">Go to chats</button>')}</div>`;
  }
}
const $$tabs = () => [...document.querySelectorAll("#tabbar [data-tab]")];
window.addEventListener("hashchange", renderRoute);

function updateBadges() {
  const set = (tab, n, dot) => { const b = document.querySelector(`#tabbar [data-tab="${tab}"] .nb`); if (!b) return; b.textContent = dot ? "" : n > 99 ? "99+" : n; b.hidden = !n; b.classList.toggle("dot", !!dot); };
  set("chats", totalUnread());
  let unseen = 0; for (const [u, list] of sState.byAuthor) if (u !== me() && !(state.priv.mutedStatus || []).includes(u) && list.some((s) => !s.views[me()])) unseen++;
  set("updates", unseen, true);
  set("settings", unreadNotifCount(), true);
  const n = totalUnread(); document.title = `${n ? `(${n}) ` : ""}${state.config.appName}`;
}
function drawBanner() {
  const el = $("#banner"); if (!el) return; const b = state.config.banner;
  el.hidden = !b?.active || !b.text; el.className = `banner ${b?.level === "warn" ? "warn" : ""}`; el.textContent = b?.text || "";
}

// ---------- session ----------
function buildShell() {
  root.innerHTML = `<div id="shell" data-tabs="1"><div id="banner" hidden></div><main id="view" tabindex="-1"></main>
    <nav id="tabbar" aria-label="Main">${[["chats", "Chats"], ["updates", "Updates"], ["communities", "Communities"], ["calls", "Calls"], ["settings", "Settings"]].map(([k, l]) => `<a href="#/${k}" data-tab="${k}">${icon(k, 24)}<span>${l}</span><i class="nb" hidden></i></a>`).join("")}</nav></div>`;
  drawBanner();
}
async function bootSession(user) {
  if (session?.uid === user.uid) return;
  teardownSession();
  const s = { uid: user.uid, listeners: new Listeners(), offs: [] }; session = s;
  state.user = user; state.owner = looksLikeOwner(user);
  try { await loadMyProfile(user.uid); }
  catch (e) { console.error(e); session = null; cleanupAuth = mountBlocked(root, { title: "Profile problem", message: e.userMessage || "We couldn't load your profile. Check your connection and try again.", onLogout: doLogout }); return; }
  if (session !== s) return;
  if (state.profile.restricted) { session = null; cleanupAuth = mountBlocked(root, { title: "Account restricted", message: `The app owner has restricted this account.${state.profile.restrictedReason ? " Reason: " + state.profile.restrictedReason : ""} (Application-level restriction.)`, onLogout: doLogout }); return; }

  // live config (maintenance / banner)
  s.listeners.add(onSnapshot(R.config("public"), (d) => { applyConfig(d.exists() ? d.data() : {}); drawBanner(); checkMaintenance(); }, () => {}));
  if (checkMaintenance()) return;
  s.listeners.add(onSnapshot(R.user(user.uid), (d) => { if (d.exists() && d.data().restricted === true) location.reload(); }, () => {}));

  buildShell();
  watchPrivate(s.listeners); startChats(s.listeners); startNotifications(s.listeners); startStatuses(s.listeners);
  startPresence(); refreshPushOnLogin();
  s.offs.push(on("chats", updateBadges), on("priv", updateBadges), on("notifs", updateBadges), on("statuses", updateBadges), on("logout", doLogout),
    on("deleting", () => { stopPresence(); s.listeners.clear(); }), on("deleting-failed", () => setTimeout(() => location.reload(), 1500)));
  if (!location.hash || location.hash === "#/" ) location.replace("#/chats");
  renderRoute(); updateBadges();
}
function checkMaintenance() {
  const m = state.config.maintenance;
  if (m?.active && !looksLikeOwner()) {
    $("#shell") && (routeCleanup?.(), routeCleanup = null);
    cleanupAuth?.(); cleanupAuth = mountBlocked(root, { title: "Maintenance", message: m.message || "GBZ Chat is undergoing maintenance. Please try again soon.", onLogout: doLogout });
    return true;
  }
  if (!m?.active && !$("#shell") && session) { location.reload(); }
  return false;
}
function teardownSession() {
  try { routeCleanup?.(); } catch (e) { /* ignore */ } routeCleanup = null; navToken++;
  if (session) { session.listeners.clear(); session.offs.forEach((f) => f()); }
  session = null; closeAllSheets();
  state.chats.clear(); state.chatsLoaded = false; state.profile = null; state.photo = ""; state.bio = ""; state.owner = false;
  state.priv = structuredClone(DEFAULT_PRIVATE); sState.byAuthor = new Map(); sState.loaded = false;
}
async function doLogout() {
  try { await stopPresence(); await pushLogoutCleanup(); } catch (e) { /* best effort */ }
  teardownSession(); await signOut(auth);
}

// ---------- auth state ----------
async function handleAuth(user) {
  if (authFlags.registering) return;
  cleanupAuth?.(); cleanupAuth = null;
  if (!user) { teardownSession(); cleanupAuth = mountAuth(root, "login"); return; }
  if (!user.emailVerified) { teardownSession(); cleanupAuth = mountVerify(root, { onDone: () => handleAuth(auth.currentUser), onLogout: doLogout }); return; }
  await bootSession(user);
}
on("authrefresh", () => handleAuth(auth.currentUser));
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeAllSheets(); });

(async function start() {
  netBar();
  await loadPublicConfig();
  onAuthStateChanged(auth, (u) => { handleAuth(u).catch((e) => handleError(e, "auth")); }, (e) => handleError(e, "auth state"));
})();
