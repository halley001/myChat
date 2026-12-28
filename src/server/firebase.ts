import "server-only";
import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { settings } from "./settings";

function app(): App {
  const [existing] = getApps();
  if (existing) return existing;
  const { projectId, usingEmulators } = settings();
  if (usingEmulators) return initializeApp({ projectId });
  return initializeApp({ projectId, credential: cert(serviceAccount(projectId)) });
}

function serviceAccount(projectId: string) {
  const json = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!json) throw new Error("FIREBASE_SERVICE_ACCOUNT is not set. See .env.example.");
  let key: Record<string, string>;
  try {
    key = JSON.parse(json);
  } catch {
    // The parser's own message can quote the secret, so don't pass it on.
    throw new Error("FIREBASE_SERVICE_ACCOUNT is not valid JSON. Paste the whole key file.");
  }
  if (key.project_id !== projectId) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT belongs to a different project than FIREBASE_PROJECT_ID.");
  }
  return { projectId, clientEmail: key.client_email, privateKey: key.private_key };
}

export const auth = () => getAuth(app());
export const db = () => getFirestore(app());
