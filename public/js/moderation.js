// Reporting (any user) and moderation actions (verified owner only; enforced by Firestore rules).
import {
  db, collection, addDoc, serverTimestamp, getDocs, query, orderBy, limit, collectionGroup, updateDoc, doc, getDoc
} from "./firebase.js";
import { me, state } from "./database.js";
import { openSheet, toast, esc, busy, handleError, tsMs, AppError } from "./utils.js";

const REASONS = ["Spam", "Harassment or bullying", "Hate or abuse", "Impersonation", "Inappropriate content", "Scam or fraud", "Other"];

export function reportDialog({ type, targetId, targetName = "", chatId = "", msgId = "", snapshot = "" }) {
  const s = openSheet(`
    <p class="muted">Reports are reviewed by the app owner. The reported party is not notified.</p>
    <label class="lbl">Reason</label>
    <select class="input" id="rp-reason">${REASONS.map((r) => `<option>${esc(r)}</option>`).join("")}</select>
    <label class="lbl">Details (optional)</label>
    <textarea class="input" id="rp-details" rows="3" maxlength="1000"></textarea>
    <div class="dlg-actions"><button class="btn ghost" data-r="0">Cancel</button><button class="btn primary" data-r="1">Submit report</button></div>`,
  { title: `Report ${targetName || type}`, center: true });
  s.el.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-r]"); if (!b) return;
    if (b.dataset.r === "0") return s.close();
    await busy(b, async () => {
      try {
        await addDoc(collection(db, "reports"), {
          type, targetId, targetName: String(targetName).slice(0, 80), chatId, msgId, snapshot: String(snapshot).slice(0, 500),
          reporterId: me(), reason: s.el.querySelector("#rp-reason").value, details: s.el.querySelector("#rp-details").value.slice(0, 1000),
          createdAt: serverTimestamp(), status: "open"
        });
        s.close(); toast("Report submitted. Thank you.", "success");
      } catch (ex) { handleError(ex, "report"); }
    });
  });
}

// ---------- owner-only operations (rules reject anyone else) ----------
export async function loadReports(max = 100) {
  const s = await getDocs(query(collection(db, "reports"), orderBy("createdAt", "desc"), limit(max)));
  return s.docs.map((d) => ({ id: d.id, ...d.data(), createdMs: tsMs(d.data().createdAt) }));
}
export async function recordDecision(report, decision, note = "") {
  const rid = report.id;
  await addDoc(collection(db, "reports", rid, "log"), { action: decision, note: note.slice(0, 500), by: me(), at: serverTimestamp(), targetId: report.targetId, type: report.type });
  await updateDoc(doc(db, "reports", rid), { status: decision === "dismissed" || decision === "resolved" || decision === "restricted" || decision === "content-removed" ? "resolved" : "reviewing", decision, decisionNote: note.slice(0, 500), resolvedAt: serverTimestamp(), resolvedBy: me() });
}
export async function loadModerationLog(max = 60) {
  const s = await getDocs(query(collectionGroup(db, "log"), limit(max)));
  return s.docs.map((d) => ({ id: d.id, ...d.data(), ms: tsMs(d.data().at) })).sort((a, b) => b.ms - a.ms);
}
// Application-level restriction. This does NOT disable the Firebase Auth account; it only makes
// Firestore rules reject writes and makes this app show a restricted screen.
export async function setRestriction(uid, restricted, reason = "") {
  if (!state.owner) throw new AppError("Owner only.");
  await updateDoc(doc(db, "users", uid), { restricted, restrictedReason: restricted ? reason.slice(0, 200) : "", restrictedAt: serverTimestamp() });
}
export async function removeGroupMessage(chatId, msgId) {
  const { deleteDoc } = await import("./firebase.js");
  await deleteDoc(doc(db, "chats", chatId, "messages", msgId));
}
