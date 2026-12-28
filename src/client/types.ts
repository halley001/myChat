import type { Timestamp } from "firebase/firestore";

/** Shapes stored in Firestore. src/server/chat.ts writes them. */
export interface Conversation {
  id: string;
  participants: string[];
  people: Record<string, { name: string; email: string }>;
  createdBy: string;
  lastMessage: { text: string; senderId: string; deleted?: boolean } | null;
  unread: Record<string, number>;
  lastReadAt: Record<string, Timestamp>;
  blockedBy: string[];
  closedBy?: string[]; // Missing on chats made before accounts could be deleted.
}

export interface Message {
  id: string;
  senderId: string;
  text: string;
  createdAt: Timestamp;
  deleted?: boolean;
}

/** A message typed here that Firestore hasn't delivered back yet. */
export interface Outgoing {
  id: string;
  conversationId: string;
  text: string;
  sent: boolean;
  error: string | null;
}

export function otherPerson(conversation: Conversation, uid: string) {
  const id = conversation.participants.find((p) => p !== uid) ?? uid;
  return { uid: id, name: "", email: "", ...conversation.people[id] };
}
