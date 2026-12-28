import { eraseAccount, syncName } from "@/server/chat";
import { endpoint, HttpError } from "@/server/http";
import { ACCOUNT } from "@/server/rate-limit";

export const maxDuration = 60; // Seconds. Long histories take a while to erase.

const RECENT = 5 * 60 * 1000;

/** Call after changing the display name in Firebase Authentication. */
export const PUT = endpoint(ACCOUNT, ({ uid }) => syncName(uid));

export const DELETE = endpoint(ACCOUNT, async ({ uid, signedInAt }) => {
  // A borrowed or stolen session alone must not be able to erase everything.
  if (Date.now() - signedInAt > RECENT) throw new HttpError(403, "Enter your password again first.");
  await eraseAccount(uid);
});
