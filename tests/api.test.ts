import { beforeEach, describe, expect, test, vi } from "vitest";
import { auth, db } from "@/server/firebase";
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

  test("sessions of banned people stop working at once", async () => {
    // The emulator always checks for bans, but the real service only does so
    // when asked, so make sure we ask.
    const verify = vi.spyOn(auth(), "verifyIdToken");
    try {
      await auth().updateUser(ann.uid, { disabled: true });
      expect((await ann.send(chat)).status).toBe(401);
      expect(verify).toHaveBeenCalledWith(expect.any(String), true);
    } finally {
      verify.mockRestore();
    }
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

  test("previews and names are never cut through an emoji", async () => {
    await ann.send(chat, "x".repeat(119) + "😀 and more");
    expect((await stored()).lastMessage.text).toBe("x".repeat(119) + "😀");
    await auth().updateUser(ann.uid, { displayName: "x".repeat(59) + "😀 and more" });
    await ann.api("PUT", "/account");
    expect((await stored()).people[ann.uid].name).toBe("x".repeat(59) + "😀");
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

describe("deleting a message", () => {
  const remove = (user: User, id: string) => user.api("DELETE", `/conversations/${chat}/messages/${id}`);

  test("erases its text everywhere, and only its sender can", async () => {
    const id = crypto.randomUUID();
    await ann.send(chat, "regret", id);
    expect((await remove(ben, id)).status).toBe(403);
    expect((await remove(await User.create("Eve"), id)).status).toBe(404);
    expect(await texts()).toEqual(["regret"]);
    expect((await remove(ann, id)).status).toBe(204);
    expect(await texts()).toEqual([""]);
    expect((await stored()).lastMessage).toMatchObject({ text: "", deleted: true });
    // A late retry of the send must not bring it back.
    expect((await ann.send(chat, "regret", id)).status).toBe(204);
    expect(await texts()).toEqual([""]);
  });

  test("leaves the preview alone when it wasn't the latest", async () => {
    const id = crypto.randomUUID();
    await ann.send(chat, "older", id);
    await ann.send(chat, "newer");
    await remove(ann, id);
    expect((await stored()).lastMessage.text).toBe("newer");
    expect((await remove(ann, crypto.randomUUID())).status).toBe(404);
    expect((await remove(ann, "nonsense")).status).toBe(404);
  });
});

test("a report stores the reason, who it's about and recent messages", async () => {
  await ben.send(chat, "something nasty");
  const path = `/conversations/${chat}/report`;
  expect((await ann.api("POST", path, { reason: "  " })).status).toBe(422);
  expect((await (await User.create("Eve")).api("POST", path, { reason: "Hi" })).status).toBe(404);
  expect((await ann.api("POST", path, { reason: "Abuse" })).status).toBe(204);
  const reports = (await db().collection("reports").get()).docs.map((d) => d.data());
  expect(reports).toHaveLength(1);
  expect(reports[0]).toMatchObject({
    reporterId: ann.uid,
    reported: { uid: ben.uid, name: "Ben", email: ben.email },
    reason: "Abuse",
    recentMessages: [{ senderId: ben.uid, text: "something nasty" }],
  });
});

test("a new name reaches existing conversations", async () => {
  await auth().updateUser(ann.uid, { displayName: "  Anna   Lee " });
  expect((await ann.api("PUT", "/account")).status).toBe(204);
  const { people } = await stored();
  expect(people[ann.uid]).toEqual({ name: "Anna Lee", email: ann.email });
  expect(people[ben.uid].name).toBe("Ben");
});

describe("deleting an account", () => {
  test("erases that person's words, keeps the other's, and closes the chat", async () => {
    await ann.send(chat, "ann's secret");
    await ben.send(chat, "ben's words");
    await ann.send(chat, "ann's last");
    expect((await ann.api("DELETE", "/account")).status).toBe(204);
    expect((await db().collection("rateLimits").where("uid", "==", ann.uid).get()).size).toBe(0);
    expect((await texts()).toSorted()).toEqual(["", "", "ben's words"]);
    const conversation = await stored();
    expect(conversation.people[ann.uid]).toEqual({ name: "Deleted account", email: "" });
    expect(JSON.stringify(conversation)).not.toMatch(/ann@|ann's/);
    expect((await ben.send(chat)).status).toBe(403);
    expect((await ann.send(chat)).status).toBe(403);
  });

  test("removes the chat completely once both people have left", async () => {
    await ann.send(chat);
    await ann.api("DELETE", "/account");
    expect((await ben.api("DELETE", "/account")).status).toBe(204);
    expect(await stored()).toBeUndefined();
    expect(await texts()).toEqual([]);
  });

  test("handles more messages than fit in one batch", async () => {
    const messages = db().collection("conversations").doc(chat).collection("messages");
    const batch = db().batch();
    for (let i = 0; i < 450; i++) {
      batch.set(messages.doc(), { senderId: ann.uid, text: `m${i}`, createdAt: new Date() });
    }
    await batch.commit();
    expect((await ann.api("DELETE", "/account")).status).toBe(204);
    expect(new Set(await texts())).toEqual(new Set([""]));
  });

  test("needs a recent password", async () => {
    const verify = auth().verifyIdToken.bind(auth());
    const spy = vi.spyOn(auth(), "verifyIdToken").mockImplementation(async (token) => {
      const claims = await verify(token);
      return { ...claims, auth_time: claims.auth_time - 6 * 60 };
    });
    try {
      expect((await ann.api("DELETE", "/account")).status).toBe(403);
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
    expect((await stored()).people[ann.uid].name).toBe("Ann");
  });
});

test("chats made before accounts could be deleted still work", async () => {
  const { FieldValue } = await import("firebase-admin/firestore");
  await db().collection("conversations").doc(chat).update({ closedBy: FieldValue.delete() });
  expect((await ann.send(chat)).status).toBe(204);
  expect((await ann.api("DELETE", "/account")).status).toBe(204);
});
