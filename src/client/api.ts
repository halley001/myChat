import type { User } from "firebase/auth";

/** Call our API as `user`. Throws an Error whose message can be shown. */
export async function api<T = void>(user: User, method: string, path: string, body?: object): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${await user.getIdToken()}`,
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
  });
  if (response.ok) return (response.status === 204 ? undefined : await response.json()) as T;
  const { detail } = await response.json().catch(() => ({}));
  throw new Error(detail ?? "Something went wrong. Try again.");
}
