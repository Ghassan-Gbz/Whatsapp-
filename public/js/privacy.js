// Privacy settings. Visibility for photo / bio / last seen / online is ENFORCED by Firestore rules
// (each lives in its own users/{uid}/meta/{kind} document carrying a `vis` field).
// Read receipts and status audience are applied by this client at send time (see README for limits).
import { state, me, emit, on, getUsers, hydrateAvatars, isBlocked } from "./database.js";
import { esc, icon, delegate, toast, handleError, avatarHtml, emptyState, busy } from "./utils.js";
import { setVisibility, setPriv, unblockUser } from "./users.js";
import { contactList } from "./contacts.js";

const VIS = [["everyone", "Everyone"], ["contacts", "My contacts"], ["nobody", "Nobody"]];
const sel = (id, cur, opts = VIS) => `<select class="input sm" id="${id}">${opts.map(([v, l]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${l}</option>`).join("")}</select>`;

export function mountPrivacy(container) {
  const draw = () => {
    const p = state.priv.privacy;
    container.innerHTML = `
    <div class="page"><header class="topbar"><button class="icon-btn" data-action="back">${icon("back")}</button><h1>Privacy</h1></header>
    <div class="page-body">
      <div class="section-h">Who can see my personal info</div>
      <div class="card setting-list">
        <div class="setting"><div><b>Profile photo</b><small>Enforced by server rules</small></div>${sel("v-photo", state.vis.photo)}</div>
        <div class="setting"><div><b>Bio</b><small>Enforced by server rules</small></div>${sel("v-bio", state.vis.bio)}</div>
        <div class="setting"><div><b>Last seen</b><small>Enforced by server rules</small></div>${sel("v-lastseen", state.vis.lastseen)}</div>
        <div class="setting"><div><b>Online status</b><small>Enforced by server rules</small></div>${sel("v-online", state.vis.online)}</div>
      </div>
      <p class="muted small-note">"My contacts" means people you have a direct chat with and have not blocked. Name and @username are always visible to signed-in users so people can find you.</p>
      <div class="section-h">Messaging</div>
      <div class="card setting-list">
        <label class="setting"><div><b>Read receipts</b><small>If off, you won't mark messages as read (and others' reads are not guaranteed to show).</small></div><input type="checkbox" class="switch" id="rr" ${p.readReceipts !== false ? "checked" : ""}></label>
      </div>
      <div class="section-h">Status privacy</div>
      <div class="card setting-list">
        <div class="setting"><div><b>Who can see my status updates</b></div>${sel("sa", p.statusAudience, [["contacts", "My contacts"], ["selected", "Only selected people…"], ["except", "My contacts except…"], ["me", "Only me"]])}</div>
        <button class="setting btn-row" data-action="pick" ${["selected", "except"].includes(p.statusAudience) ? "" : "disabled"}><div><b>Selected / excluded people</b><small>${(p.statusList || []).length} chosen</small></div>${icon("chevron", 18)}</button>
      </div>
      <div class="section-h">Blocked</div>
      <div class="card"><button class="btn-row full" data-action="blocked"><b>Blocked users</b><span class="muted">${state.priv.blocked.length}</span>${icon("chevron", 18)}</button></div>
    </div></div>`;
  };
  draw();
  const off1 = on("priv", draw); const off2 = on("profile", draw);
  container.addEventListener("change", async (e) => {
    const t = e.target;
    try {
      if (t.id?.startsWith("v-")) { await setVisibility(t.id.slice(2), t.value); toast("Updated", "success", 1200); }
      else if (t.id === "rr") await setPriv({ "privacy.readReceipts": t.checked });
      else if (t.id === "sa") { await setPriv({ "privacy.statusAudience": t.value }); }
    } catch (ex) { handleError(ex, "privacy"); draw(); }
  });
  const off3 = delegate(container, {
    back: () => history.back(),
    blocked: () => { location.hash = "#/settings/blocked"; },
    pick: async () => {
      const list = await contactList();
      const cur = new Set(state.priv.privacy.statusList || []);
      const { openSheet } = await import("./utils.js");
      const s = openSheet(`<div class="list">${list.map((u) => `<label class="row">${avatarHtml({ name: u.name, uid: u.uid, size: 38 })}<div class="row-main"><div class="row-title">${esc(u.name)}</div></div><input type="checkbox" class="switch" value="${esc(u.uid)}" ${cur.has(u.uid) ? "checked" : ""}></label>`).join("") || "<p class='muted'>You have no contacts yet. Contacts are people you chat with.</p>"}</div><div class="dlg-actions"><button class="btn primary block" id="sv">Save</button></div>`, { title: state.priv.privacy.statusAudience === "except" ? "Hide status from…" : "Share status with…" });
      hydrateAvatars(s.el);
      s.el.querySelector("#sv").onclick = async () => {
        const ids = [...s.el.querySelectorAll("input:checked")].map((i) => i.value);
        try { await setPriv({ "privacy.statusList": ids }); s.close(); } catch (ex) { handleError(ex, "status list"); }
      };
    }
  });
  return () => { off1(); off2(); off3(); };
}

export function mountBlocked(container) {
  const draw = async () => {
    const users = await getUsers(state.priv.blocked);
    container.querySelector("#bl").innerHTML = users.length ? users.map((u) => `<div class="row">${avatarHtml({ name: u.name, uid: u.uid, size: 44 })}<div class="row-main"><div class="row-title">${esc(u.name)}</div><div class="row-sub">${u.username ? "@" + esc(u.username) : ""}</div></div><button class="btn small ghost" data-action="unb" data-uid="${esc(u.uid)}">Unblock</button></div>`).join("") : emptyState("ban", "No blocked users", "People you block can't message you, and you can't message them.");
    hydrateAvatars(container);
  };
  container.innerHTML = `<div class="page"><header class="topbar"><button class="icon-btn" data-action="back">${icon("back")}</button><h1>Blocked users</h1></header><div class="page-body" id="bl"></div></div>`;
  draw(); const off1 = on("priv", draw);
  const off2 = delegate(container, { back: () => history.back(), unb: (b) => busy(b, () => unblockUser(b.dataset.uid)) });
  return () => { off1(); off2(); };
}
