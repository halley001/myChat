const NO_MATCH = "That email and password don't match.";

const MESSAGES: Record<string, string> = {
  "auth/email-already-in-use": "An account with that email already exists. Sign in instead.",
  "auth/invalid-credential": NO_MATCH,
  "auth/wrong-password": NO_MATCH,
  "auth/user-not-found": NO_MATCH,
  "auth/invalid-email": "Enter a valid email address.",
  "auth/user-disabled": "This account has been disabled.",
  "auth/too-many-requests": "Too many attempts. Wait a few minutes and try again.",
  "auth/network-request-failed": "Can't connect. Check your internet connection.",
};

export const errorCode = (error: unknown) => (error as { code?: string } | null)?.code ?? "";

export function authErrorMessage(error: unknown): string {
  const code = errorCode(error);
  return (
    MESSAGES[code] ??
    (code.includes("password") ? "Choose a stronger password." : "Something went wrong. Try again.")
  );
}
