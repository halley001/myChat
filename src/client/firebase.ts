import { getApps, initializeApp, type FirebaseOptions } from "firebase/app";
import {
  browserLocalPersistence, connectAuthEmulator, indexedDBLocalPersistence, initializeAuth, type Auth,
} from "firebase/auth";
import { connectFirestoreEmulator, getFirestore, type Firestore } from "firebase/firestore";

export interface ClientConfig {
  firebase: FirebaseOptions;
  emulators: { auth: string; firestore: string } | null;
}

export interface Firebase {
  auth: Auth;
  db: Firestore;
}

let firebase: Firebase | undefined;

/** Connect once per page load. Browser only. */
export function connect({ firebase: options, emulators }: ClientConfig): Firebase {
  if (firebase) return firebase;
  const app = getApps()[0] ?? initializeApp(options);
  const auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence],
  });
  const db = getFirestore(app);
  if (emulators) {
    const [host = "", port] = emulators.firestore.split(":");
    connectAuthEmulator(auth, `http://${emulators.auth}`, { disableWarnings: true });
    connectFirestoreEmulator(db, host, Number(port));
  }
  return (firebase = { auth, db });
}
