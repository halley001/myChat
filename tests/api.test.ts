import { beforeEach, describe, expect, test, vi } from "vitest";
import { db } from "@/server/firebase";
import { MESSAGES } from "@/server/rate-limit";
import { callAs, User, wipe } from "./helpers";

let ann: User;
let ben: User;
let chat: string;

const stored = async () => (await db().collection("conversations").doc(chat).get()).data()!;
const texts = async () =>
  (await db().collection("conversations").doc(chat).collection("messages").get()).docs.map((d) => d.get("text"));

beforeEach(async () => {
  await wipe();
  [ann, ben] = await Promise.all([User.create("Ann"), User.create("Ben")]);
  chat = (await ann.startChat(ben.email)).body.id;
});

describe("access", () => {
  test("requires a valid token", async () => {
    expect((await callAs(null, ben.email)).status).toBe(401);
    expect((await callAs("nonsense", ben.email)).status).toBe(401);
  });

  test("unverified users can't start a chat", async () => {
    const una = await User.create("Una", { verified: false });
    expect((await una.startChat(ben.email)).status).toBe(403);
  });

  test("outsiders can't touch a conversation", async () => {
    const eve = await User.create("Eve");
    const path = `/conversations/${chat}`;
    const blocked = await eve.send(chat);
    expect(blocked.status).toBe(404);
    expect(await eve.send("0".repeat(64))).toEqual(blocked);
    expect((await eve.api("POST", `${path}/read`)).status).toBe(404);
    expect((await eve.api("PUT", `${path}/block`)).status).toBe(404);
    expect((await eve.api("DELETE", `${path}/block`)).status).toBe(404);
  });
});

describe("starting a conversation", () => {
  test("both people get the same one", async () => {
    expect((await ben.startChat(`  ${ann.email.toUpperCase()} `)).body.id).toBe(chat);
    const conversation = await stored();
    expect(conversation.participants.toSorted()).toEqual([ann.uid, ben.uid].toSorted());
    expect(conversation.createdBy).toBe(ann.uid);
    expect(conversation.people[ben.uid]).toEqual({ name: "Ben", email: ben.email });
  });

  test("reopening keeps its state", async () => {
    await ann.send(chat, "keep me");
    await ben.startChat(ann.email);
    expect((await stored()).lastMessage.text).toBe("keep me");
  });

  test("unknown and unverified people look the same", async () => {
    const una = await User.create("Una", { verified: false });
    const unknown = await ann.startChat("nobody@example.com");
    expect(unknown.status).toBe(404);
    expect(await ann.startChat(una.email)).toEqual(unknown);
  });

  test.each([
    ["ann@example.com", 400],
    ["not-an-email", 422],
  ])("rejects %s", async (email, status) => {
    expect((await ann.startChat(email)).status).toBe(status);
  });
});

describe("messages", () => {
  test("update the preview and unread count", async () => {
    expect((await ann.send(chat, "  first  ")).status).toBe(204);
    expect((await ann.send(chat, "x".repeat(500))).status).toBe(204);
    const conversation = await stored();
    expect(conversation.unread).toEqual({ [ann.uid]: 0, [ben.uid]: 2 });
    expect(conversation.lastMessage.text).toBe("x".repeat(120));
    expect((await texts()).toSorted()).toEqual(["first", "x".repeat(500)]);
  });

  test("retrying doesn't duplicate, and ids can't be reused by others", async () => {
    const id = crypto.randomUUID();
    expect((await ann.send(chat, "hello", id)).status).toBe(204);
    expect((await ann.send(chat, "hello", id)).status).toBe(204);
    expect((await stored()).unread[ben.uid]).toBe(1);
    expect((await ben.send(chat, "overwrite", id)).status).toBe(409);
    expect(await texts()).toEqual(["hello"]);
  });

  test.each([["empty", ""], ["blank", "   \n "], ["too long", "x".repeat(4001)]])(
    "rejects %s text",
    async (_, text) => {
      expect((await ann.send(chat, text)).status).toBe(422);
    },
  );

  test("reading clears only your own unread count", async () => {
    await ann.send(chat);
    await ben.send(chat);
    expect((await ben.api("POST", `/conversations/${chat}/read`)).status).toBe(204);
    const conversation = await stored();
    expect(conversation.unread).toEqual({ [ann.uid]: 1, [ben.uid]: 0 });
    expect(Object.keys(conversation.lastReadAt)).toEqual([ben.uid]);
  });

  test("are rate limited per user, until the window passes", async () => {
    for (let i = 0; i < MESSAGES.max; i++) expect((await ann.send(chat)).status).toBe(204);
    expect((await ann.send(chat)).status).toBe(429);
    expect((await ben.send(chat)).status).toBe(204);
    const later = Date.now() + MESSAGES.seconds * 1000;
    const clock = vi.spyOn(Date, "now").mockReturnValue(later);
    try {
      expect((await ann.send(chat)).status).toBe(204);
    } finally {
      clock.mockRestore();
    }
  });
});

test("a block stops both sides, and only the blocker can lift it", async () => {
  const path = `/conversations/${chat}/block`;
  expect((await ben.api("PUT", path)).status).toBe(204);
  expect((await ann.send(chat)).status).toBe(403);
  expect((await ben.send(chat)).status).toBe(403);
  await ann.api("DELETE", path);
  await ann.startChat(ben.email);
  expect((await ann.send(chat)).status).toBe(403);
  await ben.api("DELETE", path);
  expect((await ann.send(chat)).status).toBe(204);
});
