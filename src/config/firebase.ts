import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged, User } from 'firebase/auth';
import { getFirestore, doc, getDocFromServer } from 'firebase/firestore';
import firebaseConfigJson from '../../firebase-applet-config.json';

const firebaseConfig = {
  apiKey: firebaseConfigJson.apiKey,
  authDomain: firebaseConfigJson.authDomain,
  projectId: firebaseConfigJson.projectId,
  storageBucket: firebaseConfigJson.storageBucket,
  messagingSenderId: firebaseConfigJson.messagingSenderId,
  appId: firebaseConfigJson.appId,
  measurementId: firebaseConfigJson.measurementId || undefined
};

// Initialize Firebase App safely
export const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

// Safe, non-blocking Analytics initialization (dynamically imported so iframe storage sandbox doesn't block app boot)
export let analytics: unknown = null;
if (typeof window !== 'undefined' && firebaseConfig.measurementId) {
  // Run asynchronously without blocking app rendering
  setTimeout(() => {
    import('firebase/analytics')
      .then(({ getAnalytics, isSupported }) => {
        return isSupported().then((supported) => {
          if (supported) {
            analytics = getAnalytics(app);
          }
        });
      })
      .catch((err) => {
        console.debug('Firebase Analytics skipped or not supported in current environment:', err);
      });
  }, 1000);
}

// Initialize Auth
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

// Initialize Firestore
export const db = getFirestore(app, firebaseConfigJson.firestoreDatabaseId);

// Check whether Firestore is reachable/provisioned without throwing console errors if unprovisioned
export const firestoreReadyPromise: Promise<boolean> =
  typeof window !== 'undefined'
    ? getDocFromServer(doc(db, 'test', 'connection'))
        .then(() => true)
        .catch((error) => {
          if (
            error instanceof Error &&
            (error.message.includes('the client is offline') ||
              error.message.includes('NOT_FOUND') ||
              error.message.includes('unavailable'))
          ) {
            return false;
          }
          // Permission denied or other server response still means Firestore is online and reachable
          return true;
        })
    : Promise.resolve(false);

export { signInWithPopup, signOut, onAuthStateChanged };
export type { User };
