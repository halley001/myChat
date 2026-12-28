import { auth } from "@/server/firebase";
import * as accountRoute from "@/app/api/account/route";
import * as blockRoute from "@/app/api/conversations/[id]/block/route";
import * as messagesRoute from "@/app/api/conversations/[id]/messages/route";
import * as messageRoute from "@/app/api/conversations/[id]/messages/[messageId]/route";
import * as readRoute from "@/app/api/conversations/[id]/read/route";
import * as reportRoute from "@/app/api/conversations/[id]/report/route";
import * as conversationsRoute from "@/app/api/conversations/route";

const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
// Never let the suite, which wipes all data, reach a real project.
if (!authHost || !firestoreHost) throw new Error("Run the tests with `npm test`, which starts the emulators.");

const project = process.env.GCLOUD_PROJECT ?? "demo-mychat";
export const DOCUMENTS = `http://${firestoreHost}/v1/projects/${project}/databases/(default)/documents`;

export async function wipe() {
  for (const url of [
    `http://${authHost}/emulator/v1/projects/${project}/accounts`,
    `http://${firestoreHost}/emulator/v1/projects/${project}/databases/(default)/documents`,
  ]) {
    const response = await fetch(url, { method: "DELETE" });
    if (!response.ok) throw new Error(`Couldn't reset ${url}`);
  }
}

async function call(token: string | null, method: string, path: string, body?: unknown) {
  const request = new Request(`http://test/api${path}`, {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const [, root, id = "", action, messageId = ""] = path.split("/");
  const route: Record<string, unknown> = root === "account"
    ? accountRoute
    : messageId
      ? messageRoute
      : action
        ? { messages: messagesRoute, read: readRoute, block: blockRoute, report: reportRoute }[action]!
        : conversationsRoute;
  const handler = route[method] as (r: Request, c: { params: Promise<{ id: string; messageId: string }> }) => Promise<Response>;
  const response = await handler(request, { params: Promise.resolve({ id, messageId }) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

export const callAs = (token: string | null, email: string) =>
  call(token, "POST", "/conversations", { email });

export class User {
  private constructor(
    readonly uid: string,
    readonly email: string,
    private readonly token: string,
  ) {}

  static async create(name: string, { verified = true } = {}) {
    const email = `${name.toLowerCase()}@example.com`;
    const password = "password123";
    const { uid } = await auth().createUser({ email, password, displayName: name, emailVerified: verified });
    const response = await fetch(
      `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      },
    );
    return new User(uid, email, ((await response.json()) as { idToken: string }).idToken);
  }

  api(method: string, path: string, body?: unknown) {
    return call(this.token, method, path, body);
  }

  startChat(email: string) {
    return this.api("POST", "/conversations", { email });
  }

  send(chatId: string, text = "hello", id: string = crypto.randomUUID()) {
    return this.api("POST", `/conversations/${chatId}/messages`, { id, text });
  }

  /** Talk to Firestore as a browser would, subject to firestore.rules. */
  firestore(method: string, path: string, body?: unknown) {
    return fetch(`${DOCUMENTS}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
}
