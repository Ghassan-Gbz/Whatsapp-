// Username validation, availability checks and lookups.
// The actual reservation happens inside a Firestore transaction in auth.js (registerUser).
import { getDoc } from "./firebase.js";
import { R } from "./database.js";

export const RESERVED = ["admin", "administrator", "owner", "support", "system", "gbz", "root", "moderator"];
export const USERNAME_RE = /^[a-z0-9_]{3,20}$/;

export function validateUsername(raw) {
  const u = String(raw || "").trim();
  if (u.length < 3 || u.length > 20) return "Username must be 3–20 characters.";
  if (!USERNAME_RE.test(u)) return "Use lowercase letters, numbers and underscores only.";
  if (RESERVED.includes(u)) return "That username is reserved.";
  return null;
}
export async function isUsernameAvailable(u) {
  const err = validateUsername(u); if (err) return false;
  const s = await getDoc(R.username(u));
  return !s.exists();
}
// Returns the uid that owns this username, or null.
export async function lookupUsername(u) {
  const name = String(u || "").trim().toLowerCase().replace(/^@/, "");
  if (!USERNAME_RE.test(name)) return null;
  const s = await getDoc(R.username(name));
  return s.exists() ? s.data().uid : null;
}
