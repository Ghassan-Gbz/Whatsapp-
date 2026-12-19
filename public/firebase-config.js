// GBZ Chat — Firebase project configuration (existing project: ghassan-messenger).
// These values are PUBLIC client identifiers. Security comes from firestore.rules, not from hiding them.
export const firebaseConfig = {
  apiKey: "AIzaSyDRhqnwerp-iU2HMUqSAdB5ghFgeoexFks",
  authDomain: "ghassan-messenger.firebaseapp.com",
  projectId: "ghassan-messenger",
  storageBucket: "ghassan-messenger.firebasestorage.app",
  messagingSenderId: "657773308851",
  appId: "1:657773308851:web:e136366e370e7ca7c5b9c6"
};

// Public Web Push (VAPID) key for Firebase Cloud Messaging.
export const VAPID_KEY =
  "BCHV_LkhucnBTorfgs9cL47-zifdRd1J6Z_j6nqgqLI1yiCvEkRt8dqUMvcHDCQ09vVEG8F8wLTOOppTAjxE9kc";

// Owner identity. NOTE: these constants only drive UI hints.
// Real authorization is enforced by firestore.rules (isOwner()).
export const OWNER_UID = "Koi04hngouay3balYgsRfkOrcRR2";
export const OWNER_EMAIL = "gbzkhan8@gmail.com";

export const SDK_VERSION = "13.5.1";
export const APP_VERSION = "1.0.0";
export const DEVELOPER = "Ghassan Bin Zia";
export const GITHUB_REPO = "https://github.com/Ghassan-Gbz/Ghassan-Messenger";
