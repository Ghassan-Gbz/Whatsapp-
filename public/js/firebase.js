// Single point of Firebase initialisation (SDK 13.5.1, CDN modular ES modules).
import { firebaseConfig, SDK_VERSION } from "../firebase-config.js";
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  initializeFirestore, getFirestore, persistentLocalCache, persistentMultipleTabManager
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";

export * from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
export * from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";

// Initialise once, even if this module were evaluated twice.
export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

function createDb() {
  try {
    // Offline persistence (IndexedDB) with multi-tab support. Falls back automatically.
    return initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
    });
  } catch (e) {
    return getFirestore(app); // already initialised or persistence unsupported
  }
}
export const db = createDb();
export const auth = getAuth(app);
export const FIREBASE_SDK = SDK_VERSION;

// Messaging is loaded lazily: it is unsupported in many WebViews.
export async function loadMessaging() {
  const mod = await import("https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging.js");
  const supported = await mod.isSupported().catch(() => false);
  if (!supported) return null;
  return { mod, messaging: mod.getMessaging(app) };
}
