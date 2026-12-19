// Private owner control center. Reaching this screen is NOT authorization.
// Every read/write below is checked by firestore.rules isOwner() (uid + email + email_verified).
// The screen additionally probes owner_check/probe on the server before showing any dashboard.
import {
  auth, db, doc, getDoc, setDoc, deleteDoc, updateDoc, collection, collectionGroup, query, where, orderBy, limit, getDocs,
  getCountFromServer, serverTimestamp, Timestamp
} from "./firebase.js";
import { state, R, me, looksLikeOwner, emit, DEFAULT_CONFIG, hydrateAvatars, peekUser } from "./database.js";
import {
  esc, icon, avatarHtml, delegate, toast, handleError, AppError, busy, confirmDialog, promptDialog, fmtFull, fmtDateTime, tsMs,
  compressImage, pickImage, skeletonRows, emptyState, randomId
} from "./utils.js";
import { OWNER_UID, OWNER_EMAIL, DEVELOPER } from "../firebase-config.js";
import { searchPeople } from "./search.js";
import { lookupUsername } from "./usernames.js";
import { loadReports, recordDecision, loadModerationLog, setRestriction, removeGroupMessage } from "./moderation.js";
import { listChannels, saveChannel, removeChannel } from "./channels.js";

const TABS = [["overview", "Overview", "grid"], ["users", "Users", "user"], ["mod", "Moderation", "flag"], ["groups", "Groups", "communities"], ["config", "App config", "settings"], ["channels", "Channels", "megaphone"], ["tools", "Tools", "shield"]];

export function mountVault(container) {
  let tab = "overview"; let dead = false;
  const shell = (inner) => `<div class="page admin"><header class="topbar"><button class="icon-btn" data-action="exit">${icon("back")}</button><h1>Owner Control Center</h1></header>${inner}</div>`;
  container.innerHTML = shell(`<div class="page-body"><div class="card center"><div class="verify-ic">${icon("shield", 38)}</div><h3>Verifying owner…</h3>${skeletonRows(1)}</div></div>`);

  async function verify() {
    const u = auth.currentUser;
    const checks = [["UID matches owner", u?.uid === OWNER_UID], ["Email matches owner", u?.email === OWNER_EMAIL], ["Email verified", u?.emailVerified === true]];
    if (!looksLikeOwner()) {
      container.innerHTML = shell(`<div class="page-body"><div class="card center"><div class="verify-ic warn">${icon("lock", 38)}</div><h3>Restricted area</h3><p class="muted">Only the verified application owner can open this panel. Authorization is enforced by server-side Firestore rules, not by this screen.</p>${checks.map(([l, ok]) => `<div class="check-row ${ok ? "ok" : "bad"}">${icon(ok ? "check" : "x", 16)} ${l}</div>`).join("")}</div></div>`);
      return;
    }
    try { await getDoc(doc(db, "owner_check", "probe")); } // succeeds only if rules recognise the owner
    catch (e) {
      container.innerHTML = shell(`<div class="page-body"><div class="card center"><div class="verify-ic warn">${icon("lock", 38)}</div><h3>Server denied access</h3><p class="muted">Firestore rules did not authorise this account (${esc(e.code || "error")}). Check that firestore.rules are published.</p></div></div>`);
      return;
    }
    state.owner = true; draw();
  }

  function draw() {
    container.innerHTML = shell(`<nav class="admin-tabs">${TABS.map(([k, l, ic]) => `<button class="${k === tab ? "on" : ""}" data-action="tab" data-t="${k}">${icon(ic, 16)} ${l}</button>`).join("")}</nav><div class="page-body" id="ab">${skeletonRows(2)}</div><p class="credit">Developed by ${DEVELOPER}</p>`);
    sections[tab](container.querySelector("#ab"));
  }
  const cnt = async (q) => { try { return (await getCountFromServer(q)).data().count; } catch (e) { return "n/a"; } };

  const sections = {
    async overview(el) {
      const week = Timestamp.fromMillis(Date.now() - 7 * 864e5);
      const [users, groups, comms, chans, open, total, newU] = await Promise.all([
        cnt(collection(db, "users")), cnt(query(collection(db, "chats"), where("type", "==", "group"))), cnt(query(collection(db, "chats"), where("type", "==", "community"))),
        cnt(collection(db, "channels")), cnt(query(collection(db, "reports"), where("status", "==", "open"))), cnt(collection(db, "reports")),
        cnt(query(collection(db, "users"), where("createdAt", ">=", week)))
      ]);
      if (dead) return;
      const cfg = state.config;
      el.innerHTML = `<div class="stats">${[["Registered users", users], ["New (7 days)", newU], ["Groups", groups], ["Communities", comms], ["Channels", chans], ["Open reports", open], ["All reports", total]].map(([l, v]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join("")}</div>
      <div class="card"><div class="lbl">Configuration status</div><p>App name: <b>${esc(cfg.appName)}</b><br>Registration: <b>${cfg.registrationOpen === false ? "closed" : "open"}</b><br>Maintenance: <b>${cfg.maintenance?.active ? "ACTIVE" : "off"}</b><br>Banner: <b>${cfg.banner?.active ? "shown" : "hidden"}</b></p></div>
      <p class="muted small-note">Counts are Firestore aggregate queries run now (one read per 1,000 documents). Direct-message chat counts are intentionally unavailable: rules do not let even the owner enumerate private chats. "Available profiles" equals registered users with a profile document.</p>`;
    },
    async users(el) {
      el.innerHTML = `<div class="searchbar">${icon("search", 18)}<input id="uq" type="search" placeholder="Search username or name (prefix)"></div><div id="ur">${skeletonRows(3)}</div>`;
      const render = async (users) => { el.querySelector("#ur").innerHTML = users.map(userCard).join("") || emptyState("user", "No users", "Nothing matched."); hydrateAvatars(el); };
      const loadRecent = async () => { const s = await getDocs(query(collection(db, "users"), orderBy("createdAt", "desc"), limit(20))); await render(s.docs.map((d) => ({ uid: d.id, ...d.data(), createdMs: tsMs(d.data().createdAt) }))); };
      loadRecent().catch((e) => handleError(e, "users"));
      let t; el.querySelector("#uq").addEventListener("input", (e) => { clearTimeout(t); t = setTimeout(async () => { const q = e.target.value.trim(); if (q.length < 2) return loadRecent(); try { const r = await searchPeople(q, 20); await render(r.map((u) => ({ ...u }))); } catch (x) { handleError(x, "users"); } }, 350); });
    },
    async mod(el) {
      el.innerHTML = `<div class="seg wide"><button class="on" data-action="rfilter" data-f="open">Open</button><button data-action="rfilter" data-f="all">All</button><button data-action="rfilter" data-f="log">Decision log</button></div><div id="rl">${skeletonRows(3)}</div>`;
      el._load = async (f) => {
        const box = el.querySelector("#rl"); box.innerHTML = skeletonRows(2);
        try {
          if (f === "log") { const log = await loadModerationLog(); box.innerHTML = log.map((l) => `<div class="card"><b>${esc(l.action)}</b> · ${esc(l.type || "")}<br><small class="muted">${esc(fmtDateTime(l.ms))} · target ${esc(l.targetId || "")}</small>${l.note ? `<p>${esc(l.note)}</p>` : ""}</div>`).join("") || emptyState("flag", "No decisions logged", ""); return; }
          const rs = (await loadReports()).filter((r) => f === "all" || r.status === "open"); el._reports = new Map(rs.map((r) => [r.id, r]));
          box.innerHTML = rs.map((r) => `<div class="card report ${r.status}"><div class="row-top"><b>${esc(r.type)} report</b><span class="tag ${r.status === "open" ? "warn" : ""}">${esc(r.status)}</span></div>
            <p><b>${esc(r.reason)}</b>${r.details ? ` — ${esc(r.details)}` : ""}</p>${r.snapshot ? `<blockquote>${esc(r.snapshot)}</blockquote>` : ""}
            <small class="muted">Target: ${esc(r.targetName || "")} (${esc(r.targetId)})${r.chatId ? ` · chat ${esc(r.chatId)}` : ""} · ${esc(fmtDateTime(r.createdMs))}</small>
            <div class="btn-grid"><button class="btn small ghost" data-action="rdismiss" data-id="${esc(r.id)}">Dismiss</button><button class="btn small ghost" data-action="rresolve" data-id="${esc(r.id)}">Resolve</button>
            ${r.type === "user" || r.type === "message" ? `<button class="btn small danger" data-action="rrestrict" data-id="${esc(r.id)}">Restrict user</button>` : ""}
            ${r.type === "message" && r.msgId ? `<button class="btn small danger" data-action="rremove" data-id="${esc(r.id)}">Remove message</button>` : ""}</div></div>`).join("") || emptyState("flag", "No reports", "Nothing to review.");
        } catch (e) { handleError(e, "reports"); }
      };
      el._load("open");
    },
    async groups(el) {
      try {
        const [g, c] = await Promise.all([getDocs(query(collection(db, "chats"), where("type", "==", "group"), limit(50))), getDocs(query(collection(db, "chats"), where("type", "==", "community"), limit(50)))]);
        const all = [...g.docs, ...c.docs].map((d) => ({ id: d.id, ...d.data(), ms: tsMs(d.data().createdAt) }));
        el.innerHTML = `<p class="muted small-note">Metadata only. Private direct chats are never exposed to the owner. Restrictions below are application-level changes to the group document.</p>` + (all.map((x) => `<div class="card"><div class="row-top"><b>${esc(x.name)}</b><span class="tag">${esc(x.type)}</span></div><small class="muted">${(x.members || []).length} members · ${(x.admins || []).length} admins · created ${esc(fmtDateTime(x.ms))}<br>${esc(x.id)}</small>${x.desc ? `<p>${esc(x.desc)}</p>` : ""}<div class="btn-grid"><button class="btn small ghost" data-action="glock" data-id="${esc(x.id)}" data-v="${x.announceOnly ? 0 : 1}">${x.announceOnly ? "Unlock sending" : "Lock (admins only)"}</button><button class="btn small ghost" data-action="gscrub" data-id="${esc(x.id)}">Scrub name/photo</button><button class="btn small danger" data-action="gdel" data-id="${esc(x.id)}">Delete group</button></div></div>`).join("") || emptyState("communities", "No groups yet", ""));
      } catch (e) { handleError(e, "groups"); }
    },
    config(el) {
      const c = { ...DEFAULT_CONFIG, ...state.config }; const f = c.features || {}; const val = (x) => esc(x ?? "");
      el.innerHTML = `<form id="cf" class="card" novalidate>
        <div class="field"><label>App name</label><input class="input" id="c-name" maxlength="40" value="${val(c.appName)}"></div>
        <div class="field"><label>Welcome message</label><input class="input" id="c-wel" maxlength="140" value="${val(c.welcomeMessage)}"></div>
        <div class="field"><label>Accent colour</label><input type="color" id="c-acc" value="${val(c.branding?.accent || "#25d9a0")}"></div>
        <label class="setting"><b>Registration open</b><input type="checkbox" class="switch" id="c-reg" ${c.registrationOpen !== false ? "checked" : ""}></label>
        <div class="section-h">Announcement banner</div>
        <label class="setting"><b>Show banner</b><input type="checkbox" class="switch" id="c-ban" ${c.banner?.active ? "checked" : ""}></label>
        <div class="field"><input class="input" id="c-bant" maxlength="200" placeholder="Banner text" value="${val(c.banner?.text)}"></div>
        <div class="field"><select class="input" id="c-banl">${["info", "warn"].map((l) => `<option ${c.banner?.level === l ? "selected" : ""}>${l}</option>`).join("")}</select></div>
        <div class="section-h">Maintenance notice</div>
        <label class="setting"><div><b>Maintenance mode</b><small>Non-owner users see a maintenance screen</small></div><input type="checkbox" class="switch" id="c-mt" ${c.maintenance?.active ? "checked" : ""}></label>
        <div class="field"><input class="input" id="c-mtm" maxlength="200" placeholder="Maintenance message" value="${val(c.maintenance?.message)}"></div>
        <div class="section-h">Features</div>
        ${[["statuses", "Statuses"], ["channels", "Channels"], ["communities", "Communities"], ["groups", "Group creation"], ["imageSharing", "Image sharing"]].map(([k, l]) => `<label class="setting"><b>${l}</b><input type="checkbox" class="switch" data-f="${k}" ${f[k] !== false ? "checked" : ""}></label>`).join("")}
        <button class="btn primary block" type="submit">Save configuration</button></form>
        <div class="section-h">System announcements</div>
        <form id="af" class="card" novalidate><div class="field"><input class="input" id="a-t" maxlength="80" placeholder="Title"></div><div class="field"><textarea class="input" id="a-b" rows="3" maxlength="500" placeholder="Message"></textarea></div><button class="btn primary block" type="submit">Publish announcement</button></form><div id="al"></div>`;
      const loadAnn = async () => { const s = await getDocs(query(collection(db, "app_config"), where("kind", "==", "announcement"), limit(20))); el.querySelector("#al").innerHTML = s.docs.map((d) => ({ id: d.id, ...d.data(), ms: tsMs(d.data().createdAt) })).sort((a, b) => b.ms - a.ms).map((a) => `<div class="card"><b>${esc(a.title)}</b><p>${esc(a.body)}</p><small class="muted">${esc(fmtDateTime(a.ms))}</small> <button class="btn small ghost danger-t" data-action="adel" data-id="${esc(a.id)}">Delete</button></div>`).join(""); };
      loadAnn().catch(() => {}); el._reloadAnn = loadAnn;
      el.querySelector("#cf").addEventListener("submit", async (e) => {
        e.preventDefault(); const b = e.target.querySelector("button[type=submit]");
        await busy(b, async () => {
          try {
            const features = {}; el.querySelectorAll("[data-f]").forEach((i) => { features[i.dataset.f] = i.checked; });
            const cfg = { appName: el.querySelector("#c-name").value.trim() || "GBZ Chat", welcomeMessage: el.querySelector("#c-wel").value.trim(), registrationOpen: el.querySelector("#c-reg").checked, branding: { accent: el.querySelector("#c-acc").value }, banner: { active: el.querySelector("#c-ban").checked, text: el.querySelector("#c-bant").value.trim(), level: el.querySelector("#c-banl").value }, maintenance: { active: el.querySelector("#c-mt").checked, message: el.querySelector("#c-mtm").value.trim() }, features, updatedAt: serverTimestamp(), updatedBy: me() };
            await setDoc(R.config("public"), cfg, { merge: true }); toast("Configuration saved", "success");
          } catch (ex) { handleError(ex, "config"); }
        });
      });
      el.querySelector("#af").addEventListener("submit", async (e) => {
        e.preventDefault(); const t = el.querySelector("#a-t").value.trim(), b = el.querySelector("#a-b").value.trim(); if (!t) return toast("Enter a title", "error");
        try { await setDoc(doc(db, "app_config", `ann_${Date.now()}_${randomId(4)}`), { kind: "announcement", title: t, body: b, createdAt: serverTimestamp(), by: me() }); e.target.reset(); toast("Announcement published", "success"); loadAnn(); } catch (ex) { handleError(ex, "announcement"); }
      });
    },
    async channels(el) {
      const list = await listChannels(true);
      el.innerHTML = `<button class="btn primary block" data-action="chnew">${icon("plus", 18)} New official channel</button>${list.map((c) => `<div class="card"><div class="row-top"><b>${esc(c.name)}</b><a href="#/channel/${esc(c.id)}">Open</a></div><p class="muted">${esc(c.description || "")}</p><small class="muted">Posting delegates: ${(c.admins || []).length}</small><div class="btn-grid"><button class="btn small ghost" data-action="chedit" data-id="${esc(c.id)}">Edit</button><button class="btn small danger" data-action="chdel" data-id="${esc(c.id)}">Delete</button></div></div>`).join("") || emptyState("megaphone", "No channels", "Create the first official channel.")}`;
      el._channels = new Map(list.map((c) => [c.id, c]));
    },
    tools(el) {
      el.innerHTML = `<div class="card"><h3>Expired content cleanup</h3><p class="muted">Deletes messages whose <code>expiresAt</code> has passed, using a collection-group query (index: messages.expiresAt). Clients also clean up opportunistically; there is no scheduled backend on the Spark plan, so deletion is not exact-time.</p><button class="btn primary" data-action="purge">Purge up to 100 expired messages</button><p id="pr" class="muted"></p></div>
      <div class="card"><h3>Owner identity</h3><p class="muted">UID: ${esc(OWNER_UID)}<br>Email: ${esc(OWNER_EMAIL)}<br>Authorization = Firestore rules (uid + email + email_verified).</p></div>
      <div class="card"><h3>About suspensions</h3><p class="muted">"Restrict user" is an <b>application-level</b> flag: Firestore rules reject that user's writes and the app shows a restricted screen. It does <b>not</b> disable their Firebase Authentication account. To disable the Auth account use the Firebase Console → Authentication → Users.</p></div>
      <p class="credit">Developed by ${DEVELOPER}</p>`;
    }
  };
  function userCard(u) {
    return `<div class="card user-card">${avatarHtml({ name: u.name, uid: u.uid, size: 46 })}<div class="row-main"><div class="row-title">${esc(u.name)} ${u.restricted ? '<span class="tag warn">Restricted</span>' : ""}</div><div class="row-sub">@${esc(u.username)}</div><small class="muted">Joined ${esc(fmtFull(u.createdMs || tsMs(u.createdAt)))}<br>UID ${esc(u.uid)}${u.restricted && u.restrictedReason ? `<br>Reason: ${esc(u.restrictedReason)}` : ""}</small></div>
      <div class="btn-grid"><button class="btn small ghost" data-action="uview" data-uid="${esc(u.uid)}">Profile</button>${u.restricted ? `<button class="btn small ghost" data-action="ulift" data-uid="${esc(u.uid)}">Lift</button>` : `<button class="btn small danger" data-action="urestrict" data-uid="${esc(u.uid)}">Restrict</button>`}</div></div>`;
  }
  const body = () => container.querySelector("#ab");
  const refresh = () => sections[tab](body());
  const off = delegate(container, {
    exit: () => history.back(),
    tab: (b) => { tab = b.dataset.t; draw(); },
    uview: (b) => { location.hash = `#/user/${b.dataset.uid}`; },
    urestrict: async (b) => { const r = await promptDialog({ title: "Restrict user", label: "Reason (shown to the user)", maxLength: 200 }); if (r === null) return; await setRestriction(b.dataset.uid, true, r); toast("User restricted (application-level)", "success"); refresh(); },
    ulift: async (b) => { await setRestriction(b.dataset.uid, false); toast("Restriction lifted", "success"); refresh(); },
    rfilter: (b) => { container.querySelectorAll("[data-action=rfilter]").forEach((x) => x.classList.toggle("on", x === b)); body()._load(b.dataset.f); },
    rdismiss: async (b) => { await recordDecision(body()._reports.get(b.dataset.id), "dismissed"); toast("Dismissed", "success"); body()._load("open"); },
    rresolve: async (b) => { const n = await promptDialog({ title: "Resolve report", label: "Decision note", maxLength: 300 }); if (n === null) return; await recordDecision(body()._reports.get(b.dataset.id), "resolved", n); body()._load("open"); },
    rrestrict: async (b) => { const r = body()._reports.get(b.dataset.id); const reason = await promptDialog({ title: "Restrict reported user", label: "Reason", value: r.reason, maxLength: 200 }); if (reason === null) return; await setRestriction(r.targetId, true, reason); await recordDecision(r, "restricted", reason); body()._load("open"); },
    rremove: async (b) => { const r = body()._reports.get(b.dataset.id); if (!(await confirmDialog({ title: "Remove message?", message: "Only group/community messages can be removed by the owner. Direct messages stay private.", confirmText: "Remove", danger: true }))) return; await removeGroupMessage(r.chatId, r.msgId); await recordDecision(r, "content-removed"); body()._load("open"); },
    glock: async (b) => { await updateDoc(R.chat(b.dataset.id), { announceOnly: b.dataset.v === "1" }); toast("Updated", "success"); refresh(); },
    gscrub: async (b) => { if (await confirmDialog({ title: "Scrub group identity?", message: "Renames the group to 'Removed by admin' and clears its picture and description.", confirmText: "Scrub", danger: true })) { await updateDoc(R.chat(b.dataset.id), { name: "Removed by admin", desc: "", photoURL: "" }); refresh(); } },
    gdel: async (b) => { if (await confirmDialog({ title: "Delete group document?", message: "Members lose the group. Old messages remain orphaned in Firestore.", confirmText: "Delete", danger: true })) { await deleteDoc(R.chat(b.dataset.id)); refresh(); } },
    adel: async (b) => { await deleteDoc(doc(db, "app_config", b.dataset.id)); body()._reloadAnn(); },
    chnew: () => channelForm(null),
    chedit: (b) => channelForm(body()._channels.get(b.dataset.id)),
    chdel: async (b) => { if (await confirmDialog({ title: "Delete channel?", message: "Posts stay orphaned in Firestore.", confirmText: "Delete", danger: true })) { await removeChannel(b.dataset.id); refresh(); } },
    purge: (b) => busy(b, async () => {
      const s = await getDocs(query(collectionGroup(db, "messages"), where("expiresAt", "<=", Timestamp.now()), limit(100)));
      let n = 0; await Promise.all(s.docs.map((d) => deleteDoc(d.ref).then(() => { n++; }).catch(() => {})));
      container.querySelector("#pr").textContent = `Deleted ${n} of ${s.size} expired messages found.`;
    })
  });
  async function channelForm(ch) {
    const { openSheet } = await import("./utils.js"); let photo = ch?.photoURL || "";
    const admins = await Promise.all((ch?.admins || []).map((u) => import("./database.js").then((m) => m.getUser(u))));
    const s = openSheet(`<div class="field"><label>Name</label><input class="input" id="cn" maxlength="60" value="${esc(ch?.name || "")}"></div><div class="field"><label>Description</label><textarea class="input" id="cd" rows="3" maxlength="400">${esc(ch?.description || "")}</textarea></div><div class="field"><label>Posting delegates (usernames, comma separated)</label><input class="input" id="ca" value="${esc(admins.map((a) => a.username).join(", "))}"></div><button class="btn ghost block" id="cp">Choose picture${photo ? " (set)" : ""}</button><div class="dlg-actions"><button class="btn primary block" id="cs">Save channel</button></div>`, { title: ch ? "Edit channel" : "New channel" });
    s.el.querySelector("#cp").onclick = async () => { const f = await pickImage(); if (f) try { photo = await compressImage(f, { maxDim: 256 }); toast("Picture set", "success", 1200); } catch (e) { handleError(e, "pic"); } };
    s.el.querySelector("#cs").onclick = (e) => busy(e.currentTarget, async () => {
      try {
        const names = s.el.querySelector("#ca").value.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
        const uids = (await Promise.all(names.map(lookupUsername))).filter(Boolean);
        if (uids.length !== names.length) throw new AppError("One of the usernames doesn't exist.");
        const name = s.el.querySelector("#cn").value; if (!name.trim()) throw new AppError("Name required.");
        await saveChannel(ch?.id, { name, description: s.el.querySelector("#cd").value, photoURL: photo, admins: uids });
        s.close(); toast("Channel saved", "success"); refresh();
      } catch (ex) { handleError(ex, "channel"); }
    });
  }
  verify();
  return () => { dead = true; off(); };
}
