# GBZ Chat — Premium Real-Time Messaging

**Developed by Ghassan Bin Zia** · GitHub: `Ghassan-Gbz` · Repo: https://github.com/Ghassan-Gbz/Ghassan-Messenger
Android package ID (set in WebToApp): `com.gbz.messenger`

A real Firebase-connected messenger built with plain HTML/CSS/JS ES modules (no build step), targeting your **existing** Firebase project `ghassan-messenger` on the **Spark (free)** plan. SDK: Firebase JS **13.5.1** from the official CDN.

> There is no fake data anywhere: no seeded users, messages, online dots, call history or notification counts. Everything shown comes from Firestore/Auth.

---
## 1. What is inside

```
GBZ-Chat/
├── index.html            ├── firebase.json            ├── firestore.rules
├── manifest.json         ├── firestore.indexes.json   ├── firebase-config.js
├── service-worker.js     └── README.md
├── css/   main · auth · chat · groups · admin · responsive
├── js/    app · firebase · utils · database · auth · usernames · users · contacts · chats · messages
│          groups · statuses · communities · channels · notifications · privacy · search · moderation
│          admin · settings · calls
└── assets/icons (192/512/maskable PNG + SVG) · assets/images/logo.svg
```
System fonts are used (fast, no font files). `firebase-config.js` holds your exact config, VAPID key and owner constants.

## 2. Firestore data model (existing collections kept)
| Path | Purpose |
|---|---|
| `app_config/public` | app name, welcome text, banner, maintenance, feature flags, registration switch (owner-write; readable before login) |
| `app_config/ann_*` | owner announcements (`kind: "announcement"`) |
| `owner_check/probe` | owner authorization probe (only the verified owner can read/write) |
| `usernames/{name}` | unique username reservation `{uid}` (created in a transaction) |
| `users/{uid}` | public-to-signed-in profile: `name, nameLower, username, createdAt, restricted` — **no email** |
| `users/{uid}/meta/{photo|bio|lastseen|online|private}` | **privacy-enforced** profile fields (each has a `vis` field the rules check) + your private settings/block list |
| `users/{uid}/pushTokens/{id}` | FCM web-push tokens (owner only) |
| `users/{uid}/notifications/{id}` | in-app notifications (others may create, only you read) |
| `chats/{id}` | `self_<uid>`, `dm_<uidA>_<uidB>` (sorted, deterministic → no duplicate DMs), random-ID groups, communities (`type: "community"`) |
| `chats/{id}/messages/{id}` | messages (server timestamps, receipts, reactions, replies, expiry) |
| `chats/{id}/joins/{uid}`, `/requests/{uid}` | invite redemption / approval requests |
| `invites/{code}` | group/community invitation codes (expiry, revoke) |
| `statuses/{sid}` | 24-hour updates with an `audience` array |
| `channels/{cid}`, `/posts/{pid}`, `/followers/{uid}` | official channels (owner-created) |
| `reports/{rid}`, `/log/{id}` | user reports + moderation decision log (owner-only read) |

Additional sub-collections are used only where needed: `users/*/meta` (per-field privacy enforcement), `chats/*/joins|requests` (secure invite flow), `users/*/notifications`, `channels/*/followers`.

## 3. Security model (firestore.rules)
* `isOwner()` = UID **and** email **and** `email_verified == true`. The hidden route/7-tap are only convenience; the dashboard additionally probes `owner_check/probe` on the server and every admin read/write is re-checked by rules.
* Users can only change `name/nameLower` on their own profile; `restricted` is owner-only. There is no role field a user can edit.
* Messages: `senderId == auth.uid`, `createdAt == request.time`, strict field allow-lists and length limits, images ≤ 50,000 bytes of JPEG/WebP data-URL. Edit only by the sender within 15 minutes (server time); delete-for-everyone only by the sender (or a group admin); receipts/reactions/stars/delete-for-me can only touch the caller's own uid.
* Groups: only `admins` can change settings/membership; a member can only remove **themselves**; `admins` must stay a subset of `members`; joining requires an unrevoked, unexpired invite whose join-doc is created in the same atomic batch. Max 100 members.
* Blocking: the block list is private to the blocker, but rules read it to refuse DM creation/messages in **either** direction.
* Privacy: photo / bio / last-seen / online live in separate docs; rules deny reads unless `vis` allows (`everyone`, or `contacts` = you share a DM chat and are not blocked).
* Owner can read **group/community metadata** and delete messages in groups for moderation, but **cannot read direct chats**.

### Known limits of the rules (honest list)
* "Contacts" means *people you have a direct chat with*; there is no phone-book sync.
* `lastMessage`/`unread`/`typing` are writable by every chat member (needed for sending); a malicious member could tamper with the *preview text* of the chat list, not with message documents.
* Read-receipt and status-audience preferences are applied by the client; a modified client could ignore them.
* Status audience lists are not cross-checked against contacts/blocks by rules.
* View counters on channel posts are approximate (any follower can increment by 1; not de-duplicated).
* Linking a group to a community checks admin rights of the *community* in rules; the "you administer this group" check is client-side.
* Messages are **not end-to-end encrypted**.

## 4. Media (Spark-plan constraint)
No Firebase Storage. Images are resized client-side, encoded as **WebP (JPEG fallback)** data-URLs, targeting ≤ 45,000 bytes and hard-capped at **50,000 bytes**; only JPEG/WebP inputs are accepted; rules re-check type prefix and size. This suits small compressed pictures only — **no video, audio, documents or large photos**.

## 5. Search (honest)
Firestore has no full-text search. People: exact username lookup + case-insensitive **prefix** range queries on `username`/`nameLower`. Groups/channels: substring filtering of data you can already read. In-chat search: filters the latest 400 messages loaded on demand. Prefix ≠ full text (`ali` finds `alice`, `lice` does not).

## 6. Expiry & cleanup
Spark has no scheduled backend, so nothing is deleted at an exact moment:
* Expired statuses and disappearing messages are **hidden immediately** by the client.
* Own expired statuses are deleted when you open the app; expired messages are deleted by any member who opens the chat; the owner has *Admin → Tools → Purge expired messages* (collection-group query on `messages.expiresAt`).
* Firestore TTL policies (Console → Firestore → TTL) can delete `expiresAt` documents server-side if you enable them for `statuses`/`messages`; this is separate configuration.
* Old push tokens (>60 days) are pruned on login.

## 7. Notifications — what works and what does not
| Capability | Status |
|---|---|
| In-app toasts + notification center (messages, mentions, reactions, group add/approval/admin/removal, owner announcements) | ✅ Firestore listeners, while the app is open |
| OS notifications while the page/WebView is alive in background | ✅ if permission granted |
| FCM token registration with your VAPID key, refresh, per-device on/off, delete on logout | ✅ stored in `users/{uid}/pushTokens` |
| **Securely triggering a push to another user's device while the app is closed** | ❌ **Needs a trusted backend** (Cloud Functions/Blaze or your own server holding FCM service credentials). Not possible on Spark; no insecure client-side FCM sending is included. The service worker already shows incoming `push` events; the integration point is: your future server reads `users/{uid}/pushTokens/*` and sends FCM messages with `data: {chatId, title, body}`. |

Android may suspend WebView pages; a website-only APK cannot promise WhatsApp-level background delivery.

## 8. Calls
Not implemented — the tab is labelled **Coming soon**. Real calls need WebRTC signalling (Firestore could carry SDP) **plus STUN/TURN relay servers**; free public TURN servers are unreliable and rate-limited, so nothing is faked.

## 9. Admin panel
Open by tapping **Settings → About & App Info → app logo** seven times, or visit `#/__gbz_vault__` while signed in as the verified owner (`gbzkhan8@gmail.com`). Tabs: Overview (aggregate counts), Users (search/restrict), Moderation (reports, decisions, log, remove group messages), Groups, App config (name, welcome text, accent, banner, maintenance, feature switches, registration, announcements), Channels, Tools.
* "Restrict user" is an **application-level** flag enforced by rules (writes refused) and a blocked screen; it does **not** disable the Firebase Auth account — use Firebase Console → Authentication for that.
* Direct-message totals are intentionally unavailable (privacy).

## 10. Deploy (Android-friendly path)
1. **Download** the ZIP, open it with your phone's file manager (e.g. Files by Google) and *Extract*. You get a `GBZ-Chat` folder.
2. **GitHub**: open https://github.com/Ghassan-Gbz/Ghassan-Messenger in Chrome → *Add file → Upload files* → select everything inside `GBZ-Chat` (keep `css`, `js`, `assets` folders) → *Commit changes*.
3. **Firebase Console** (console.firebase.google.com → project *GBZ Chat*):
   * **Authentication → Sign-in method → enable Email/Password.** Authentication → Templates: check the *Email address verification* and *Password reset* templates; add your hosting domain under *Settings → Authorized domains* (`ghassan-messenger.web.app` is there by default).
   * **Firestore Database** → create (production mode) if it doesn't exist.
   * **Rules**: Firestore → *Rules* tab → paste `firestore.rules` → **Publish**.
   * **Indexes**: Firestore → *Indexes*. Your two composite indexes and the `messages.expiresAt` override are kept in `firestore.indexes.json`. No new composite index is required by this app. If you use the CLI: `firebase deploy --only firestore:rules,firestore:indexes`.
4. **Hosting** (needs a computer or Termux/Cloud Shell; the console cannot upload folders):
   ```
   npm i -g firebase-tools && firebase login
   firebase use ghassan-messenger
   firebase deploy --only hosting,firestore
   ```
   Your `firebase.json` hosting block (`public: "."`) is preserved; the file adds `firestore` config and cache headers, and ignores `firestore.rules`, `README.md`, `*.zip` from hosting.
5. **Two-account test**: open `https://ghassan-messenger.web.app` in Chrome and an incognito tab, register two accounts (different emails), verify both emails, then search the other's exact username and chat.
6. **Owner account**: the owner Auth user (`gbzkhan8@gmail.com`, UID `Koi04hngouay3balYgsRfkOrcRR2`) must register in the app (username e.g. `ghassan`) and verify the email; admin access then works through the rules.
   Optional: create `app_config/public` from Admin → App config (first save creates it).

## 11. APK with WebToApp
1. In WebToApp choose **Website** and enter `https://ghassan-messenger.web.app` (recommended — enables service worker, push registration and HTTPS APIs) *or* **ZIP** and select the ZIP (ZIP/`file://` mode can't register service workers or FCM and Firebase Auth may be restricted — prefer the URL).
2. App name: `GBZ Chat`. **Package name / ID: `com.gbz.messenger`** (HTML cannot set this; it is a converter setting). Version `1.0.0`.
3. Icon: upload `assets/icons/icon-512.png` (use `maskable-512.png` if the tool supports adaptive icons). Theme/status-bar colour `#0b1220`, background `#070b14`, orientation portrait.
4. Enable: JavaScript, DOM storage/IndexedDB, internet, file chooser (for choosing pictures), notifications if offered. Generate → install the APK → log in and test.
Depends on the WebView/converter: file picker, notification permission prompts, FCM in WebView, back-button behaviour (hash routing makes back work like screens), background execution.

## 12. Testing status — read honestly
**Performed in the build environment (no Firebase credentials/emulator, no Java):**
* ✅ Every JS module passes `node --check` syntax validation.
* ✅ Static import/export verification: every `import { … }` resolves to a real export, and every SDK function imported exists in the Firebase 13.5.1 CDN bundles (firestore, auth, messaging).
* ✅ ESLint `no-undef` pass over all modules.
* ✅ The app is served by the preview runtime and the production build completes.
* ✅ PWA icons rendered and inspected.

**NOT performed — pending manual verification against real Firebase (please run them):**
Registration, email verification, login/logout, password reset, duplicate-username rejection · two-account messaging, receipts, replies, edit-window, delete-for-everyone, pagination · people search, DM start, block/unblock · group create/add/remove/promote/leave, unauthorized-promotion attempt, invite links/approval · statuses & audience · channels · admin panel as normal user (must be denied) and as verified owner · **all Firestore security rules** (use the Rules Playground or the emulator with `@firebase/rules-unit-testing`) · collection-group purge rule (`messages.expiresAt`, see note below) · FCM token registration on a real device · WebToApp APK behaviour.

Rules caveat to verify first: the owner collection-group query on `messages` relies on the rule `resource.data.expiresAt != null` being accepted for a `where("expiresAt","<=",…)` query. If the console rejects it, the opportunistic member-side cleanup still works; only the owner purge tool is affected.

### Manual checklist
- [ ] Register → email arrives → verify screen auto-advances → app loads
- [ ] Register with an existing username → clear error and no orphan Auth account
- [ ] Wrong password shows a generic error; reset email arrives
- [ ] A↔B messages arrive instantly; ticks go ✓ → ✓✓ → blue ✓✓ when B opens the chat
- [ ] Edit within 15 min works; after 15 min is rejected; B cannot edit/delete A's messages
- [ ] Scroll up loads older messages (30 per page)
- [ ] Block B → neither can send; unblock restores
- [ ] Group: member cannot make themselves admin; admin can; removed user loses access
- [ ] Normal user opening `#/__gbz_vault__` sees "Restricted area" and rules reject admin reads
- [ ] Owner changes banner → appears for other users live
- [ ] Offline: airplane mode shows the offline bar; queued message sends on reconnect

## 13. Local development
Any static server works, e.g. `npx serve .` (HTTPS or `localhost` is required for service workers). Add `localhost` to Firebase Auth authorized domains.
