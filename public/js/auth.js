// Authentication: registration (transactional username reservation), login, verification, reset.
import {
  auth, db, runTransaction, serverTimestamp, doc, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, signOut, deleteUser, updateProfile, setPersistence,
  browserLocalPersistence, browserSessionPersistence
} from "./firebase.js";
import { state, R, emit } from "./database.js";
import { validateUsername, isUsernameAvailable } from "./usernames.js";
import { $, esc, icon, toast, busy, delegate, debounce, AppError, compressImage, pickImage, handleError, avatarHtml, errorMessage } from "./utils.js";
import { DEFAULT_PRIVATE, DEFAULT_VIS } from "./database.js";

export const authFlags = { registering: false };

const MESSAGES = {
  "auth/email-already-in-use": "An account with this email already exists. Try logging in.",
  "auth/invalid-email": "That email address doesn't look valid.",
  "auth/weak-password": "Password is too weak. Use at least 8 characters.",
  "auth/invalid-credential": "Incorrect email or password.",
  "auth/wrong-password": "Incorrect email or password.",
  "auth/user-not-found": "Incorrect email or password.",
  "auth/user-disabled": "This account has been disabled.",
  "auth/network-request-failed": "Network error. Check your connection and try again.",
  "auth/too-many-requests": "Too many attempts. Please wait a few minutes and try again.",
  "auth/requires-recent-login": "Please log in again to perform this action."
};
export const authMessage = (e) => MESSAGES[e?.code] || errorMessage(e);

export async function registerUser({ name, username, email, password, photoURL }) {
  authFlags.registering = true;
  let cred = null; let ok = false;
  try {
    cred = await createUserWithEmailAndPassword(auth, email, password);
    const uid = cred.user.uid;
    try {
      await runTransaction(db, async (tx) => {
        const uref = R.username(username);
        if ((await tx.get(uref)).exists()) throw new AppError("That username is already taken.");
        const now = serverTimestamp();
        tx.set(uref, { uid, createdAt: now });
        tx.set(R.user(uid), { name, nameLower: name.toLowerCase(), username, createdAt: now, restricted: false });
        tx.set(R.meta(uid, "photo"), { photoURL: photoURL || "", vis: DEFAULT_VIS.photo });
        tx.set(R.meta(uid, "bio"), { bio: "", vis: DEFAULT_VIS.bio });
        tx.set(R.meta(uid, "lastseen"), { lastSeen: now, vis: DEFAULT_VIS.lastseen });
        tx.set(R.meta(uid, "online"), { online: false, ts: now, vis: DEFAULT_VIS.online });
        tx.set(R.meta(uid, "private"), structuredClone(DEFAULT_PRIVATE));
      });
    } catch (e) {
      // Roll back the Auth account so the email isn't left orphaned.
      await deleteUser(cred.user).catch(() => signOut(auth).catch(() => {}));
      throw e;
    }
    await updateProfile(cred.user, { displayName: name }).catch(() => {});
    await sendEmailVerification(cred.user).catch(() => {});
    ok = true;
  } finally {
    authFlags.registering = false;
    if (ok) emit("authrefresh");
  }
}
export async function login(email, password, remember) {
  await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
  return signInWithEmailAndPassword(auth, email, password);
}
export const resetPassword = (email) => sendPasswordResetEmail(auth, email);
export const resendVerification = () => sendEmailVerification(auth.currentUser);
export async function refreshVerification() {
  const u = auth.currentUser; if (!u) return false;
  await u.reload();
  if (u.emailVerified) { await u.getIdToken(true); return true; } // refresh token so rules see email_verified
  return false;
}
export const logoutUser = () => signOut(auth);

// ---------------- UI ----------------
const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const shell = (inner) => `
  <div class="auth-screen"><div class="auth-glow"></div>
    <div class="auth-card">
      <img class="auth-logo" src="assets/images/logo.svg" alt="GBZ Chat logo" width="72" height="72">
      <h1 class="auth-title">${esc(state.config.appName)}</h1>
      <p class="auth-sub">${esc(state.config.welcomeMessage)}</p>
      ${inner}
      <p class="auth-foot">Developed by Ghassan Bin Zia</p>
    </div></div>`;
const pwField = (id, label, ac) => `
  <div class="field"><label for="${id}">${label}</label>
    <div class="pw"><input class="input" id="${id}" type="password" autocomplete="${ac}" required>
    <button type="button" class="icon-btn pw-toggle" data-action="togglepw" data-target="${id}" aria-label="Show password">${icon("eye", 20)}</button></div></div>`;

export function mountAuth(container, screen = "login") {
  let photoURL = ""; const unsub = [];
  const set = (s) => { screen = s; draw(); };
  const err = (m) => { const e = $("#auth-err", container); if (e) { e.textContent = m || ""; e.style.display = m ? "block" : "none"; } };

  function draw() {
    if (screen === "login") {
      container.innerHTML = shell(`
        <form id="f" novalidate>
          <div class="field"><label for="email">Email</label><input class="input" id="email" type="email" autocomplete="email" required></div>
          ${pwField("password", "Password", "current-password")}
          <label class="check"><input type="checkbox" id="remember" checked> Keep me signed in</label>
          <div id="auth-err" class="form-err" role="alert"></div>
          <button class="btn primary block" type="submit">Log in</button>
        </form>
        <div class="auth-links"><a href="#" data-action="to-forgot">Forgot password?</a><a href="#" data-action="to-register">Create account</a></div>`);
    } else if (screen === "register") {
      container.innerHTML = shell(`
        ${state.config.registrationOpen === false ? '<div class="form-err" style="display:block">Registration is currently closed.</div>' : ""}
        <form id="f" novalidate>
          <div class="reg-photo"><button type="button" class="photo-pick" data-action="pickphoto" aria-label="Choose profile photo">${avatarHtml({ name: "?", photo: photoURL, size: 84 })}<span class="photo-badge">${icon("camera", 16)}</span></button><small>Optional photo (JPEG/WebP, auto-compressed)</small></div>
          <div class="field"><label for="name">Full name</label><input class="input" id="name" maxlength="50" autocomplete="name" required></div>
          <div class="field"><label for="username">Username</label><input class="input" id="username" maxlength="20" autocapitalize="none" autocomplete="username" required><small id="uhint" class="hint">3–20 chars: a–z, 0–9, underscore</small></div>
          <div class="field"><label for="email">Email</label><input class="input" id="email" type="email" autocomplete="email" required></div>
          ${pwField("password", "Password (min 8 characters)", "new-password")}
          ${pwField("password2", "Confirm password", "new-password")}
          <div id="auth-err" class="form-err" role="alert"></div>
          <button class="btn primary block" type="submit">Create account</button>
        </form>
        <div class="auth-links"><a href="#" data-action="to-login">Already have an account? Log in</a></div>`);
    } else if (screen === "forgot") {
      container.innerHTML = shell(`
        <form id="f" novalidate>
          <p class="muted center">Enter your email and we'll send a secure password-reset link.</p>
          <div class="field"><label for="email">Email</label><input class="input" id="email" type="email" autocomplete="email" required></div>
          <div id="auth-err" class="form-err" role="alert"></div>
          <button class="btn primary block" type="submit">Send reset link</button>
        </form>
        <div class="auth-links"><a href="#" data-action="to-login">Back to login</a></div>`);
    }
  }
  draw();

  const checkName = debounce(async () => {
    const inp = $("#username", container), hint = $("#uhint", container); if (!inp || !hint) return;
    const v = inp.value.trim(); const e = validateUsername(v);
    if (e) { hint.textContent = e; hint.className = "hint bad"; return; }
    hint.textContent = "Checking…"; hint.className = "hint";
    try { const ok = await isUsernameAvailable(v); if ($("#username", container)?.value.trim() !== v) return; hint.textContent = ok ? "✓ Username is available" : "✗ Username is already taken"; hint.className = `hint ${ok ? "good" : "bad"}`; }
    catch { hint.textContent = "Couldn't check availability right now."; hint.className = "hint"; }
  }, 400);
  const onInput = (e) => { if (e.target.id === "username") { e.target.value = e.target.value.toLowerCase(); checkName(); } };
  container.addEventListener("input", onInput);

  async function submit(e) {
    e.preventDefault();
    const btn = $("button[type=submit]", container); err("");
    const v = (id) => ($("#" + id, container)?.value ?? "").trim();
    await busy(btn, async () => {
      try {
        if (screen === "login") {
          if (!emailRe.test(v("email")) || !$("#password", container).value) return err("Enter your email and password.");
          await login(v("email"), $("#password", container).value, $("#remember", container).checked);
        } else if (screen === "forgot") {
          if (!emailRe.test(v("email"))) return err("Enter a valid email address.");
          await resetPassword(v("email"));
          toast("If an account exists for that email, a reset link has been sent.", "success", 6000); set("login");
        } else {
          if (state.config.registrationOpen === false) return err("Registration is currently closed.");
          const name = v("name"), username = v("username"), email = v("email");
          const p1 = $("#password", container).value, p2 = $("#password2", container).value;
          if (name.length < 1 || name.length > 50) return err("Please enter your full name (max 50 characters).");
          const ue = validateUsername(username); if (ue) return err(ue);
          if (!emailRe.test(email)) return err("Enter a valid email address.");
          if (p1.length < 8) return err("Password must be at least 8 characters.");
          if (p1 !== p2) return err("Passwords do not match.");
          if (!navigator.onLine) return err("You appear to be offline.");
          await registerUser({ name, username, email, password: p1, photoURL });
          toast("Account created. Check your email to verify it.", "success", 5000);
        }
      } catch (ex) { err(authMessage(ex)); }
    });
  }
  container.addEventListener("submit", submit);

  const off = delegate(container, {
    "to-login": () => set("login"), "to-register": () => set("register"), "to-forgot": () => set("forgot"),
    togglepw: (b) => { const i = $("#" + b.dataset.target, container); const show = i.type === "password"; i.type = show ? "text" : "password"; b.innerHTML = icon(show ? "eyeoff" : "eye", 20); },
    pickphoto: async () => {
      const f = await pickImage(); if (!f) return;
      try { photoURL = await compressImage(f, { maxDim: 256 }); const keep = ["name", "username", "email"].map((id) => $("#" + id, container)?.value || ""); draw(); ["name", "username", "email"].forEach((id, i) => { $("#" + id, container).value = keep[i]; }); }
      catch (ex) { handleError(ex, "photo"); }
    }
  });
  return () => { off(); checkName.cancel(); container.removeEventListener("submit", submit); container.removeEventListener("input", onInput); };
}

export function mountVerify(container, { onDone, onLogout }) {
  const email = auth.currentUser?.email || "";
  container.innerHTML = shell(`
    <div class="verify">
      <div class="verify-ic">${icon("mail", 40)}</div>
      <h2>Verify your email</h2>
      <p class="muted center">We sent a verification link to <b>${esc(email)}</b>. Open it, then come back here. This screen checks automatically.</p>
      <button class="btn primary block" data-action="check">I've verified my email</button>
      <button class="btn ghost block" data-action="resend" id="resend">Resend verification email</button>
      <button class="btn link block" data-action="logout">Use a different account</button>
      <div id="auth-err" class="form-err" role="alert"></div>
    </div>`);
  let cooldown = 0; let stopped = false;
  const poll = setInterval(async () => { try { if (!stopped && await refreshVerification()) { stopped = true; onDone(); } } catch { /* offline */ } }, 5000);
  const tick = setInterval(() => { const b = $("#resend", container); if (!b) return; if (cooldown > 0) { cooldown--; b.disabled = true; b.textContent = `Resend available in ${cooldown}s`; } else { b.disabled = false; b.textContent = "Resend verification email"; } }, 1000);
  const off = delegate(container, {
    check: async (b) => busy(b, async () => { if (await refreshVerification()) { stopped = true; onDone(); } else toast("Not verified yet. Open the link in your email first.", "info"); }),
    resend: async (b) => { if (cooldown > 0) return; await busy(b, async () => { try { await resendVerification(); cooldown = 60; toast("Verification email sent.", "success"); } catch (e) { toast(authMessage(e), "error"); } }); },
    logout: () => onLogout()
  });
  return () => { clearInterval(poll); clearInterval(tick); off(); };
}

export function mountBlocked(container, { title, message, onLogout }) {
  container.innerHTML = shell(`<div class="verify"><div class="verify-ic warn">${icon("shield", 40)}</div><h2>${esc(title)}</h2><p class="muted center">${esc(message)}</p><button class="btn ghost block" data-action="logout">Sign out</button></div>`);
  return delegate(container, { logout: onLogout });
}
