// Shared UI + helper utilities (no Firebase dependency).
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function debounce(fn, ms = 300) {
  let t; const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.cancel = () => clearTimeout(t); return d;
}
export const tsMs = (t) => (t && typeof t.toMillis === "function" ? t.toMillis() : t instanceof Date ? t.getTime() : typeof t === "number" ? t : 0);
export const randomId = (n = 20) => {
  const a = new Uint8Array(n); crypto.getRandomValues(a);
  return [...a].map((b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
};
export async function sha256Hex(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- time ----------
const two = (n) => String(n).padStart(2, "0");
export const fmtTime = (ms) => { if (!ms) return ""; const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
export function fmtDay(ms) {
  const d = new Date(ms), n = new Date();
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(n) - day(d)) / 86400000);
  if (diff === 0) return "Today"; if (diff === 1) return "Yesterday";
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: d.getFullYear() === n.getFullYear() ? undefined : "numeric" });
}
export function fmtListTime(ms) {
  if (!ms) return ""; const d = fmtDay(ms); return d === "Today" ? fmtTime(ms) : d;
}
export const fmtDateTime = (ms) => (ms ? `${fmtDay(ms)}, ${fmtTime(ms)}` : "");
export function fmtFull(ms) { return ms ? new Date(ms).toLocaleString() : "—"; }

// ---------- icons ----------
const ICONS = {
  back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  chats: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  updates: '<circle cx="12" cy="12" r="9" stroke-dasharray="4 3"/><circle cx="12" cy="12" r="3.5"/>',
  communities: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  calls: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  smile: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><path d="M9 9h.01"/><path d="M15 9h.01"/>',
  more: '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  checks: '<path d="M18 6 7 17l-5-5"/><path d="m22 10-7.5 7.5L13 16"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  reply: '<polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  forward: '<polyline points="15 17 20 12 15 7"/><path d="M4 18v-2a4 4 0 0 1 4-4h12"/>',
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  userplus: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" x2="19" y1="8" y2="14"/><line x1="22" x2="16" y1="11" y2="11"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
  eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
  archive: '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
  mute: '<path d="M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5"/><path d="M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/><path d="m2 2 20 20"/>',
  ban: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  megaphone: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>',
  wifioff: '<path d="M12 20h.01"/><path d="M8.5 16.4a5 5 0 0 1 7 0"/><path d="M5 12.9a10 10 0 0 1 5.2-2.8"/><path d="M2 8.8a15 15 0 0 1 4.2-2.7"/><path d="m2 2 20 20"/>',
  image2: '<rect width="18" height="14" x="3" y="5" rx="2"/><path d="m3 17 5-5 4 4 3-3 6 6"/>'
};
export const icon = (name, size = 22) =>
  `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;

// ---------- avatars ----------
export function hueOf(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
export function initials(name) {
  const p = String(name || "?").trim().split(/\s+/).filter(Boolean);
  return ((p[0]?.[0] || "?") + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase();
}
export function avatarHtml({ name = "?", uid = "", photo = "", size = 46, cls = "" } = {}) {
  const bg = photo ? ` style="--s:${size}px;background-image:url('${esc(photo)}')"` : ` style="--s:${size}px;--h:${hueOf(uid || name)}"`;
  return `<div class="av ${photo ? "has-photo" : ""} ${cls}"${bg}${uid ? ` data-av-uid="${esc(uid)}"` : ""}><span>${esc(initials(name))}</span></div>`;
}

// ---------- text formatting ----------
export function formatText(text, { mentions = true } = {}) {
  let t = esc(text);
  t = t.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
  if (mentions) t = t.replace(/(^|\s)@([a-z0-9_]{3,20})\b/g, '$1<span class="mention">@$2</span>');
  return t.replace(/\n/g, "<br>");
}
export const EMOJIS = "😀 😁 😂 🤣 😊 😍 😘 😎 🤔 😢 😭 😡 👍 👎 🙏 👏 🙌 💪 🔥 ✨ 🎉 ❤️ 💙 💔 😴 🤝 👀 🥳 😅 😉 😇 🤗 😮 🥺 😜 💯 ✅ ❌ 🌹 ☕ 🎂".split(" ");

// ---------- toasts / dialogs ----------
function toastHost() {
  let h = $("#toasts");
  if (!h) { h = document.createElement("div"); h.id = "toasts"; h.setAttribute("aria-live", "polite"); document.body.appendChild(h); }
  return h;
}
export function toast(msg, type = "info", ms = 3400) {
  const el = document.createElement("div");
  el.className = `toast ${type}`; el.textContent = msg; toastHost().appendChild(el);
  requestAnimationFrame(() => el.classList.add("show"));
  setTimeout(() => { el.classList.remove("show"); setTimeout(() => el.remove(), 250); }, ms);
}

const openSheets = new Set();
export function closeAllSheets() { [...openSheets].forEach((s) => s.close()); }
export function openSheet(html, { title = "", center = false, cls = "" } = {}) {
  const wrap = document.createElement("div");
  wrap.className = `sheet-backdrop ${center ? "center" : ""}`;
  wrap.innerHTML = `<div class="sheet ${cls}" role="dialog" aria-modal="true">${title ? `<div class="sheet-title">${esc(title)}</div>` : '<div class="sheet-grip"></div>'}<div class="sheet-body">${html}</div></div>`;
  document.body.appendChild(wrap);
  const api = {
    el: wrap.querySelector(".sheet-body"), root: wrap,
    close() { if (!openSheets.has(api)) return; openSheets.delete(api); wrap.classList.remove("show"); setTimeout(() => wrap.remove(), 200); document.removeEventListener("keydown", onKey); }
  };
  const onKey = (e) => { if (e.key === "Escape") api.close(); };
  document.addEventListener("keydown", onKey);
  wrap.addEventListener("click", (e) => { if (e.target === wrap) api.close(); });
  openSheets.add(api);
  requestAnimationFrame(() => wrap.classList.add("show"));
  return api;
}
export function confirmDialog({ title = "Are you sure?", message = "", confirmText = "Confirm", danger = false } = {}) {
  return new Promise((resolve) => {
    const s = openSheet(`<p class="dlg-msg">${esc(message)}</p><div class="dlg-actions"><button class="btn ghost" data-r="0">Cancel</button><button class="btn ${danger ? "danger" : "primary"}" data-r="1">${esc(confirmText)}</button></div>`, { title, center: true });
    let done = false;
    s.el.addEventListener("click", (e) => { const b = e.target.closest("[data-r]"); if (b) { done = true; s.close(); resolve(b.dataset.r === "1"); } });
    const obs = new MutationObserver(() => { if (!document.body.contains(s.root) && !done) { done = true; resolve(false); obs.disconnect(); } });
    obs.observe(document.body, { childList: true });
  });
}
export function promptDialog({ title = "", label = "", value = "", type = "text", confirmText = "OK", maxLength = 200, multiline = false } = {}) {
  return new Promise((resolve) => {
    const field = multiline
      ? `<textarea class="input" id="pd-in" maxlength="${maxLength}" rows="3">${esc(value)}</textarea>`
      : `<input class="input" id="pd-in" type="${type}" maxlength="${maxLength}" value="${esc(value)}" autocomplete="off">`;
    const s = openSheet(`<label class="lbl">${esc(label)}</label>${field}<div class="dlg-actions"><button class="btn ghost" data-r="0">Cancel</button><button class="btn primary" data-r="1">${esc(confirmText)}</button></div>`, { title, center: true });
    let done = false;
    const input = s.el.querySelector("#pd-in"); setTimeout(() => input.focus(), 60);
    s.el.addEventListener("click", (e) => { const b = e.target.closest("[data-r]"); if (b) { done = true; const v = input.value; s.close(); resolve(b.dataset.r === "1" ? v : null); } });
    const obs = new MutationObserver(() => { if (!document.body.contains(s.root) && !done) { done = true; resolve(null); obs.disconnect(); } });
    obs.observe(document.body, { childList: true });
  });
}
export function menuSheet(items, title = "") {
  return new Promise((resolve) => {
    const html = items.filter(Boolean).map((it, i) => `<button class="menu-item ${it.danger ? "danger" : ""}" data-i="${i}">${it.icon ? icon(it.icon, 20) : ""}<span>${esc(it.label)}</span></button>`).join("");
    const list = items.filter(Boolean);
    const s = openSheet(`<div class="menu-list">${html}</div>`, { title });
    s.el.addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (!b) return; s.close(); const it = list[+b.dataset.i]; resolve(it.key); });
    const obs = new MutationObserver(() => { if (!document.body.contains(s.root)) { resolve(null); obs.disconnect(); } });
    obs.observe(document.body, { childList: true });
  });
}

// ---------- events / errors / busy ----------
export function delegate(root, handlers, evt = "click") {
  const fn = (e) => {
    const t = e.target.closest("[data-action]");
    if (!t || !root.contains(t)) return;
    const h = handlers[t.dataset.action];
    if (!h) return;
    if (t.tagName === "A") e.preventDefault();
    Promise.resolve().then(() => h(t, e)).catch((err) => handleError(err, t.dataset.action));
  };
  root.addEventListener(evt, fn);
  return () => root.removeEventListener(evt, fn);
}
export async function busy(btn, fn) {
  if (!btn || btn.dataset.busy === "1") return;
  btn.dataset.busy = "1"; btn.disabled = true; btn.classList.add("loading");
  try { return await fn(); } finally { btn.dataset.busy = "0"; btn.disabled = false; btn.classList.remove("loading"); }
}
const ERR = {
  "permission-denied": "You don't have permission to do that (blocked by security rules).",
  unavailable: "Network problem. Check your connection and try again.",
  "failed-precondition": "This query needs a Firestore index or is not currently possible.",
  "resource-exhausted": "Daily free quota reached. Try again later.",
  "not-found": "That item no longer exists.",
  "deadline-exceeded": "The request timed out. Try again.",
  "auth/network-request-failed": "Network error. Check your connection.",
  "auth/too-many-requests": "Too many attempts. Please wait a moment and try again."
};
export function errorMessage(err) {
  if (!err) return "Something went wrong.";
  if (err.userMessage) return err.userMessage;
  const code = String(err.code || "").replace("firestore/", "");
  return ERR[code] || err.message || "Something went wrong.";
}
export function handleError(err, ctx = "") {
  console.error(`[GBZ] ${ctx}`, err);
  const msg = errorMessage(err);
  toast(msg, "error", 4500);
  return msg;
}
export class AppError extends Error { constructor(msg) { super(msg); this.userMessage = msg; } }

// ---------- images ----------
export const MAX_IMAGE_BYTES = 50000;
export const TARGET_MAX_BYTES = 45000;
const OK_TYPES = ["image/jpeg", "image/webp"];
export function validateImageFile(file) {
  if (!file) throw new AppError("No file selected.");
  if (!OK_TYPES.includes(file.type)) throw new AppError("Unsupported image. Please choose a JPEG or WebP picture.");
  if (file.size > 15 * 1024 * 1024) throw new AppError("Image is too large to process (max 15 MB source).");
}
async function loadBitmap(file) {
  if (window.createImageBitmap) { try { return await createImageBitmap(file); } catch (e) { /* fall through */ } }
  return new Promise((res, rej) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => { URL.revokeObjectURL(url); res(img); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new AppError("This image could not be read.")); };
    img.src = url;
  });
}
// Resize + compress to a data URL of at most 50,000 bytes (aim for ~35–45 KB).
export async function compressImage(file, { maxDim = 720, onProgress } = {}) {
  validateImageFile(file);
  const bmp = await loadBitmap(file);
  let w = bmp.width, h = bmp.height; const scale = Math.min(1, maxDim / Math.max(w, h));
  w = Math.max(1, Math.round(w * scale)); h = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement("canvas");
  const mimeProbe = document.createElement("canvas").toDataURL("image/webp").startsWith("data:image/webp") ? "image/webp" : "image/jpeg";
  let attempts = 0;
  while (attempts < 14) {
    attempts++;
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h); ctx.drawImage(bmp, 0, 0, w, h);
    for (const q of [0.86, 0.78, 0.7, 0.62, 0.54, 0.46, 0.38]) {
      const url = canvas.toDataURL(mimeProbe, q);
      if (url.length <= TARGET_MAX_BYTES) { onProgress?.(100); return url; }
    }
    onProgress?.(Math.min(95, attempts * 8));
    w = Math.max(48, Math.round(w * 0.82)); h = Math.max(48, Math.round(h * 0.82));
    await sleep(0);
  }
  const final = canvas.toDataURL(mimeProbe, 0.3);
  if (final.length > MAX_IMAGE_BYTES) throw new AppError("This image cannot be compressed under 50 KB. Try a simpler picture.");
  return final;
}
export function pickImage() {
  return new Promise((resolve) => {
    const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/jpeg,image/webp";
    inp.onchange = () => resolve(inp.files?.[0] || null); inp.oncancel = () => resolve(null); inp.click();
  });
}

// ---------- misc ----------
export function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select();
  try { document.execCommand("copy"); } finally { ta.remove(); }
  return Promise.resolve();
}
export const skeletonRows = (n = 6) => Array.from({ length: n }, () => '<div class="row skeleton-row"><div class="sk sk-av"></div><div class="sk-lines"><div class="sk sk-l1"></div><div class="sk sk-l2"></div></div></div>').join("");
export const emptyState = (ic, title, text, extra = "") => `<div class="empty">${icon(ic, 44)}<h3>${esc(title)}</h3><p>${esc(text)}</p>${extra}</div>`;
export const ls = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* quota */ } }
};
