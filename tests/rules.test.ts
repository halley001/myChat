/** firestore.rules, exercised with real user tokens over Firestore's REST API. */
import { beforeEach, expect, test } from "vitest";
import { auth } from "@/server/firebase";
import { DOCUMENTS, User, wipe } from "./helpers";

let ann: User;
let ben: User;
let chat: string;
let message: string;

beforeEach(async () => {
  await wipe();
  [ann, ben] = await Promise.all([User.create("Ann"), User.create("Ben")]);
  const { id } = (await ann.startChat(ben.email)).body;
  const messageId = crypto.randomUUID();
  await ann.send(id, "secret", messageId);
  chat = `/conversations/${id}`;
  message = `${chat}/messages/${messageId}`;
});

/** List the conversations of `uid`, the way the web client does. */
const listAs = (user: User, uid: string) =>
  user.firestore("POST", ":runQuery", {
    structuredQuery: {
      from: [{ collectionId: "conversations" }],
      where: {
        fieldFilter: {
          field: { fieldPath: "participants" },
          op: "ARRAY_CONTAINS",
          value: { stringValue: uid },
        },
      },
    },
  });

test("participants can read", async () => {
  for (const user of [ann, ben]) {
    for (const path of [chat, message, `${chat}/messages`]) {
      expect((await user.firestore("GET", path)).status).toBe(200);
    }
    expect(await (await listAs(user, user.uid)).json()).toHaveLength(1);
  }
});

test("outsiders can't read", async () => {
  const eve = await User.create("Eve");
  for (const path of [chat, message, `${chat}/messages`, "/conversations"]) {
    expect((await eve.firestore("GET", path)).status).toBe(403);
  }
  expect((await listAs(eve, ann.uid)).status).toBe(403);
});

test("anonymous visitors can't read", async () => {
  expect((await fetch(DOCUMENTS + chat)).status).toBe(403);
  expect((await fetch(DOCUMENTS + message)).status).toBe(403);
});

test("a participant whose token says unverified can't read", async () => {
  const una = await User.create("Una", { verified: false });
  await auth().updateUser(una.uid, { emailVerified: true });
  const { id } = (await ann.startChat(una.email)).body;
  expect((await una.firestore("GET", `/conversations/${id}`)).status).toBe(403);
});

test("nobody can write directly", async () => {
  const forged = { fields: { text: { stringValue: "forged" } } };
  expect((await ann.firestore("PATCH", message, forged)).status).toBe(403);
  expect((await ann.firestore("DELETE", message)).status).toBe(403);
  expect((await ann.firestore("POST", `${chat}/messages`, forged)).status).toBe(403);
  expect((await ann.firestore("PATCH", chat, forged)).status).toBe(403);
  expect((await ann.firestore("POST", "/conversations", forged)).status).toBe(403);
});

test("reports can't be read, even by the person who sent one", async () => {
  expect((await ann.api("POST", `${chat}/report`, { reason: "Spam" })).status).toBe(204);
  expect((await ann.firestore("GET", "/reports")).status).toBe(403);
});

test("rate limit records can't be read or reset", async () => {
  const record = `/rateLimits/messages_${ann.uid}`;
  expect((await ann.firestore("GET", record)).status).toBe(403);
  expect((await ann.firestore("DELETE", record)).status).toBe(403);
});
