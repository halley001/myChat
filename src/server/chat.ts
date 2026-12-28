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
 *   lastMessage:  {text, senderId, createdAt} | null
 *   unread:       {uid: count}
 *   lastReadAt:   {uid: timestamp}
 *   blockedBy:    [uid]
 * conversations/{id}/messages/{client-generated uuid}
 *   senderId, text, createdAt
 */
import { createHash } from "node:crypto";
import type { UserRecord } from "firebase-admin/auth";
import { FieldPath, FieldValue, type DocumentSnapshot } from "firebase-admin/firestore";
import { errorCode } from "./auth";
import { auth, db } from "./firebase";
import { HttpError } from "./http";

const PREVIEW_LENGTH = 120;
const NAME_LENGTH = 60;

const conversationRef = (id: string) => db().collection("conversations").doc(id);

function person(user: UserRecord) {
  // Display names are set by the user in the browser, so cap them here.
  const name = (user.displayName ?? "").trim().replace(/\s+/g, " ").slice(0, NAME_LENGTH);
  const email = user.email ?? "";
  return { name: name || email, email };
}

function requireParticipant(snapshot: DocumentSnapshot, uid: string) {
  const conversation = snapshot.data();
  // Same answer for "missing" and "not yours", so ids reveal nothing.
  if (!conversation?.participants.includes(uid)) throw new HttpError(404, "Conversation not found.");
  return conversation as { participants: string[]; blockedBy: string[] };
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
    if (conversation.blockedBy.length) {
      throw new HttpError(403, "Messages can't be sent in this conversation.");
    }
    const recipient = conversation.participants.find((p) => p !== uid)!;
    const message = { senderId: uid, text, createdAt: FieldValue.serverTimestamp() };
    transaction.create(messageRef, message);
    transaction.update(
      ref,
      "lastMessage", { ...message, text: text.slice(0, PREVIEW_LENGTH) },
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
