import { NextResponse, type NextRequest } from "next/server";
import { settings } from "@/server/settings";

/** Content Security Policy for pages. Next.js adds the nonce to its scripts. */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  const emulators = settings().usingEmulators ? " http://127.0.0.1:* http://localhost:*" : "";
  const policy = [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self'${dev ? " 'unsafe-inline'" : ""}`,
    "img-src 'self' data:",
    ...(dev ? ["font-src 'self'"] : []), // Next.js's development overlay.
    `connect-src 'self' https://*.googleapis.com${emulators}`,
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = { matcher: "/((?!api/|_next/).*)" };
