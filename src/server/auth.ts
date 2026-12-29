import "server-only";
import { auth } from "./firebase";
import { HttpError } from "./http";

// Problems with the token itself. Anything else means we couldn't check it.
const BAD_TOKEN = new Set([
  "auth/argument-error",
  "auth/id-token-expired",
  "auth/id-token-revoked",
  "auth/invalid-id-token",
  "auth/user-disabled",
  "auth/user-not-found",
]);

export const errorCode = (error: unknown) => (error as { code?: string } | null)?.code ?? "";

export interface Caller {
  uid: string;
  /** When they last entered their password, in ms. */
  signedInAt: number;
}

/** Who is calling. Requires a valid token and a verified email. */
export async function currentCaller(request: Request): Promise<Caller> {
  const token = /^Bearer (.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) throw new HttpError(401, "Sign in to continue.");
  const verifier = auth(); // Outside the try: a setup error isn't a bad token.
  let claims;
  try {
    // `true` also asks Firebase whether the account was disabled, deleted or
    // signed out. Without it, a banned person's token works for up to an hour.
    claims = await verifier.verifyIdToken(token, true);
  } catch (error) {
    if (BAD_TOKEN.has(errorCode(error))) {
      throw new HttpError(401, "Your session has expired. Sign in again.");
    }
    console.error(error);
    throw new HttpError(503, "Sign-in could not be checked. Try again.");
  }
  if (!claims.email_verified) throw new HttpError(403, "Verify your email address first.");
  return { uid: claims.uid, signedInAt: claims.auth_time * 1000 };
}
