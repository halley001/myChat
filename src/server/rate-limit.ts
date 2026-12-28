import "server-only";
import { db } from "./firebase";
import { HttpError } from "./http";

export interface Limit {
  name: string;
  max: number;
  seconds: number;
}

// Looking people up by email reveals who has an account, so keep it slow.
export const LOOKUPS: Limit = { name: "lookups", max: 20, seconds: 3600 };
export const MESSAGES: Limit = { name: "messages", max: 30, seconds: 30 };
export const UPDATES: Limit = { name: "updates", max: 120, seconds: 60 };
export const REPORTS: Limit = { name: "reports", max: 10, seconds: 3600 };
export const ACCOUNT: Limit = { name: "account", max: 20, seconds: 3600 };

/**
 * Count one use against a per-user limit. The count lives in Firestore because
 * the host runs several copies of this server, which share nothing else. Each
 * user has one small document per limit, and firestore.rules hides them all.
 */
export async function enforce(limit: Limit, uid: string): Promise<void> {
  const ref = db().collection("rateLimits").doc(`${limit.name}_${uid}`);
  const allowed = await db().runTransaction(async (transaction) => {
    const now = Date.now();
    const saved = (await transaction.get(ref)).data() as { start: number; count: number } | undefined;
    const current = saved && now - saved.start < limit.seconds * 1000 ? saved : { start: now, count: 0 };
    if (current.count >= limit.max) return false;
    transaction.set(ref, { uid, start: current.start, count: current.count + 1 });
    return true;
  });
  if (!allowed) throw new HttpError(429, "You're doing that too often. Wait a moment.");
}
