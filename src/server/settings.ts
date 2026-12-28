import type { ClientConfig } from "@/client/firebase";

/** Environment settings, read at request time so one build runs anywhere. */
export function settings() {
  const authEmulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const firestoreEmulator = process.env.FIRESTORE_EMULATOR_HOST;
  if (Boolean(authEmulator) !== Boolean(firestoreEmulator)) {
    // A half-emulated setup would mix test accounts with real data.
    throw new Error("Set both Firebase emulator hosts, or neither.");
  }
  const usingEmulators = Boolean(authEmulator && firestoreEmulator);

  const read = (name: string, emulatorDefault: string) => {
    const value = process.env[name] || (usingEmulators ? emulatorDefault : undefined);
    if (!value) throw new Error(`${name} is not set. See .env.example.`);
    return value;
  };

  return {
    usingEmulators,
    projectId: read("FIREBASE_PROJECT_ID", process.env.GCLOUD_PROJECT ?? "demo-mychat"),
    read,
    emulators:
      authEmulator && firestoreEmulator
        ? { auth: authEmulator, firestore: firestoreEmulator }
        : null,
  };
}

/** What the browser needs. None of it is secret. */
export function clientConfig(): ClientConfig {
  const { projectId, read, emulators } = settings();
  return {
    firebase: {
      projectId,
      apiKey: read("FIREBASE_API_KEY", "demo-key"),
      authDomain: read("FIREBASE_AUTH_DOMAIN", "localhost"),
      appId: read("FIREBASE_APP_ID", "demo-app"),
    },
    emulators,
  };
}
