import "server-only";
/**
 * Chat operations. All writes to conversations live here.
 *
 * conversations/{id}            id is derived from the two uids, so a pair of
 *                               people can only ever have one conversation
 *   participants: [uid, uid]
 *   people:       {uid: {name, email}}
 *   createdBy:    uid
 *   updatedAt:    timestamp
 *   lastMessage:  {id, text, senderId, createdAt, deleted?} | null
 *   unread:       {uid: count}
 *   lastReadAt:   {uid: timestamp}
 *   blockedBy:    [uid]
 *   closedBy:     [uid]         people who have deleted their account
 * conversations/{id}/messages/{client-generated uuid}
 *   senderId, text, createdAt, deleted?
 * reports/{id}                  read these in the Firebase console
 *   reporterId, reported: {uid, name, email}, reason, conversationId,
 *   recentMessages, createdAt
 */
import { createHash } from "node:crypto";
import type { UserRecord } from "firebase-admin/auth";
import { FieldPath, FieldValue, type DocumentSnapshot, type Query } from "firebase-admin/firestore";
import { errorCode } from "./auth";
import { auth, db } from "./firebase";
import { HttpError } from "./http";

const PREVIEW_LENGTH = 120;
const NAME_LENGTH = 60;
const REPORT_MESSAGES = 30;
const BATCH = 300;

const conversationRef = (id: string) => db().collection("conversations").doc(id);

/** Cut to a number of whole characters. Plain slice() can split an emoji. */
const truncate = (text: string, length: number) => [...text].slice(0, length).join("");

function person(user: UserRecord) {
  // Display names are set by the user in the browser, so cap them here.
  const name = truncate((user.displayName ?? "").trim().replace(/\s+/g, " "), NAME_LENGTH);
  const email = user.email ?? "";
  return { name: name || email, email };
}

function requireParticipant(snapshot: DocumentSnapshot, uid: string) {
  const conversation = snapshot.data();
  // Same answer for "missing" and "not yours", so ids reveal nothing.
  if (!conversation?.participants.includes(uid)) throw new HttpError(404, "Conversation not found.");
  return conversation as {
    participants: string[];
    people: Record<string, { name: string; email: string }>;
    lastMessage: { id: string } | null;
    blockedBy: string[];
    closedBy?: string[]; // Missing on chats made before accounts could be deleted.
  };
}

export async function startConversation(uid: string, email: string): Promise<string> {
  const other = await auth()
    .getUserByEmail(email)
    .catch((error: unknown) => {
      if (errorCode(error) === "auth/user-not-found") return null;
      if (errorCode(error) === "auth/invalid-email") throw new HttpError(422, "Enter a valid email address.");
      throw error;
    });
  if (other?.uid === uid) throw new HttpError(400, "That's your own email address.");
  if (!other?.emailVerified || other.disabled) {
    throw new HttpError(404, "No verified account uses that email address.");
  }

  const participants = [uid, other.uid].sort();
  const id = createHash("sha256").update(participants.join("\n")).digest("hex");
  const ref = conversationRef(id);
  const me = await auth().getUser(uid);
  await db().runTransaction(async (transaction) => {
    if ((await transaction.get(ref)).exists) return;
    transaction.create(ref, {
      participants,
      people: { [uid]: person(me), [other.uid]: person(other) },
      createdBy: uid,
      updatedAt: FieldValue.serverTimestamp(),
      lastMessage: null,
      unread: { [uid]: 0, [other.uid]: 0 },
      lastReadAt: {},
      blockedBy: [],
      closedBy: [],
    });
  });
  return id;
}

/** Store a message. Retrying with the same messageId is harmless. */
export async function sendMessage(uid: string, id: string, messageId: string, text: string): Promise<void> {
  const ref = conversationRef(id);
  const messageRef = ref.collection("messages").doc(messageId);
  await db().runTransaction(async (transaction) => {
    const conversation = requireParticipant(await transaction.get(ref), uid);
    const existing = await transaction.get(messageRef);
    if (existing.exists) {
      if (existing.get("senderId") !== uid) throw new HttpError(409, "Message id already used.");
      return;
    }
    if (conversation.blockedBy.length || conversation.closedBy?.length) {
      throw new HttpError(403, "Messages can't be sent in this conversation.");
    }
    const recipient = conversation.participants.find((p) => p !== uid)!;
    const message = { senderId: uid, text, createdAt: FieldValue.serverTimestamp() };
    transaction.create(messageRef, message);
    transaction.update(
      ref,
      "lastMessage", { ...message, id: messageId, text: truncate(text, PREVIEW_LENGTH) },
      "updatedAt", FieldValue.serverTimestamp(),
      new FieldPath("unread", recipient), FieldValue.increment(1),
    );
  });
}

export async function markRead(uid: string, id: string): Promise<void> {
  const ref = conversationRef(id);
  requireParticipant(await ref.get(), uid);
  await ref.update(
    new FieldPath("unread", uid), 0,
    new FieldPath("lastReadAt", uid), FieldValue.serverTimestamp(),
  );
}

export async function setBlocked(uid: string, id: string, blocked: boolean): Promise<void> {
  const ref = conversationRef(id);
  requireParticipant(await ref.get(), uid);
  await ref.update({ blockedBy: blocked ? FieldValue.arrayUnion(uid) : FieldValue.arrayRemove(uid) });
}

/** Erase one of your own messages. A marker stays in its place. */
export async function deleteMessage(uid: string, id: string, messageId: string): Promise<void> {
  const ref = conversationRef(id);
  const messageRef = ref.collection("messages").doc(messageId);
  await db().runTransaction(async (transaction) => {
    const conversation = requireParticipant(await transaction.get(ref), uid);
    const message = await transaction.get(messageRef);
    if (!message.exists) throw new HttpError(404, "Message not found.");
    if (message.get("senderId") !== uid) throw new HttpError(403, "You can only delete your own messages.");
    transaction.update(messageRef, { text: "", deleted: true });
    if (conversation.lastMessage?.id === messageId) {
      transaction.update(ref, { "lastMessage.text": "", "lastMessage.deleted": true });
    }
  });
}

/** Save a report, with recent messages so there is something to review. */
export async function report(uid: string, id: string, reason: string): Promise<void> {
  const ref = conversationRef(id);
  const conversation = requireParticipant(await ref.get(), uid);
  const recent = await ref.collection("messages").orderBy("createdAt", "desc").limit(REPORT_MESSAGES).get();
  const reported = conversation.participants.find((p) => p !== uid)!;
  await db().collection("reports").add({
    reporterId: uid,
    reported: { uid: reported, ...conversation.people[reported] },
    reason,
    conversationId: id,
    recentMessages: recent.docs.map((d) => ({ id: d.id, ...d.data() })).reverse(),
    createdAt: FieldValue.serverTimestamp(),
  });
}

const conversationsOf = (uid: string) =>
  db().collection("conversations").where("participants", "array-contains", uid);

/** Copy someone's current display name into all of their conversations. */
export async function syncName(uid: string): Promise<void> {
  const me = person(await auth().getUser(uid));
  await updateAll(conversationsOf(uid), new FieldPath("people", uid), me);
}

/**
 * Erase everything a person wrote and close their conversations. The other
 * people keep their own messages. The browser deletes the sign-in afterwards,
 * so if anything here fails the person can still sign in and try again.
 */
export async function eraseAccount(uid: string): Promise<void> {
  // Close conversations first, so nothing new arrives while erasing.
  await updateAll(conversationsOf(uid), "closedBy", FieldValue.arrayUnion(uid));

  for (const conversation of (await conversationsOf(uid).get()).docs) {
    const { closedBy, participants, lastMessage } = conversation.data();
    if (participants.every((p: string) => closedBy?.includes(p))) {
      await db().recursiveDelete(conversation.ref);
      continue;
    }
    const mine = conversation.ref.collection("messages").where("senderId", "==", uid);
    await updateAll(mine, "text", "", "deleted", true);
    await conversation.ref.update(
      new FieldPath("people", uid), { name: "Deleted account", email: "" },
      ...(lastMessage?.senderId === uid ? ["lastMessage.text", "", "lastMessage.deleted", true] : []),
    );
  }

  const limits = await db().collection("rateLimits").where("uid", "==", uid).get();
  await Promise.all(limits.docs.map((d) => d.ref.delete()));
}

async function updateAll(query: Query, field: string | FieldPath, value: unknown, ...more: unknown[]) {
  const { docs } = await query.select().get();
  for (let start = 0; start < docs.length; start += BATCH) {
    const batch = db().batch();
    for (const d of docs.slice(start, start + BATCH)) batch.update(d.ref, field, value, ...more);
    await batch.commit();
  }
}
