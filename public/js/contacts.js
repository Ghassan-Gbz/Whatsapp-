// "Contacts" = real people you already have a direct chat with, plus discovery by search.
// No phone-contact import is implemented (it would need a native permission bridge).
import { state, me, getUsers, hydrateAvatars } from "./database.js";
import { esc, icon, avatarHtml, debounce, delegate, emptyState, skeletonRows, handleError } from "./utils.js";
import { searchPeople, personRow } from "./search.js";
import { openDm, peerOf } from "./chats.js";

export function contactUids() {
  return [...state.chats.values()].filter((c) => c.type === "dm" && c.lastMessage).map(peerOf).filter((u) => !state.priv.blocked.includes(u));
}
export async function contactList() { return (await getUsers(contactUids())).filter((u) => !u.deleted); }

export function mountNewChat(container) {
  container.innerHTML = `
    <div class="page"><header class="topbar"><button class="icon-btn" data-action="back">${icon("back")}</button><h1>New chat</h1></header>
      <div class="searchbar">${icon("search", 18)}<input id="nq" type="search" placeholder="Search by username or name" autocomplete="off" aria-label="Find people"></div>
      <div class="page-body"><div class="stack-sm">
        <button class="row" data-action="group"><span class="round-ic">${icon("communities", 22)}</span><div class="row-main"><div class="row-title">New group</div></div></button>
        <button class="row" data-action="self"><span class="round-ic">${icon("user", 22)}</span><div class="row-main"><div class="row-title">Message yourself</div></div></button>
      </div><div id="nres"></div></div></div>`;
  const out = container.querySelector("#nres"); let seq = 0;
  async function showContacts() {
    const list = await contactList();
    out.innerHTML = list.length ? `<div class="section-h">Your contacts</div>${list.map((u) => personRow(u, "dm")).join("")}` : emptyState("userplus", "Find real people", "Search for a friend's exact username (for example @alex_99) to start chatting.");
    hydrateAvatars(out);
  }
  showContacts();
  const run = debounce(async () => {
    const q = container.querySelector("#nq").value.trim(); const my = ++seq;
    if (q.length < 2) return showContacts();
    out.innerHTML = skeletonRows(3);
    try {
      const r = await searchPeople(q); if (my !== seq) return;
      out.innerHTML = r.length ? `<div class="section-h">People</div>${r.map((u) => personRow(u, "dm")).join("")}` : emptyState("search", "No users found", "Usernames must match exactly; names match from the first letters.");
      hydrateAvatars(out);
    } catch (e) { handleError(e, "people search"); }
  }, 350);
  container.addEventListener("input", (e) => { if (e.target.id === "nq") run(); });
  const off = delegate(container, {
    back: () => history.back(), group: () => { location.hash = "#/newgroup"; }, self: () => openDm(me()),
    dm: (b) => openDm(b.dataset.uid)
  });
  return () => { run.cancel(); off(); };
}
