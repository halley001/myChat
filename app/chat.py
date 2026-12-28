"""Chat operations. All Firestore writes live here.

conversations/{id}            id is derived from the two uids, so a pair of
                              people can only ever have one conversation
  participants: [uid, uid]
  people:       {uid: {name, email}}
  createdBy:    uid
  updatedAt:    timestamp
  lastMessage:  {text, senderId, createdAt} | null
  unread:       {uid: count}
  lastReadAt:   {uid: timestamp}
  blockedBy:    [uid]
conversations/{id}/messages/{client-generated uuid}
  senderId, text, createdAt
"""

import hashlib

from fastapi import HTTPException
from firebase_admin import auth
from google.cloud import firestore

from .firebase import db

PREVIEW_LENGTH = 120
NAME_LENGTH = 60


def _conversation_ref(conversation_id: str):
    return db().collection("conversations").document(conversation_id)


def _person(user: auth.UserRecord) -> dict:
    # Display names are set by the user in the browser, so cap them here.
    name = " ".join((user.display_name or "").split())[:NAME_LENGTH]
    return {"name": name or user.email, "email": user.email}


def _load(ref, uid: str, transaction=None) -> dict:
    snapshot = ref.get(transaction=transaction)
    # Same answer for "missing" and "not yours", so ids reveal nothing.
    if not snapshot.exists or uid not in snapshot.get("participants"):
        raise HTTPException(404, "Conversation not found.")
    return snapshot.to_dict()


def start_conversation(uid: str, email: str) -> str:
    not_found = HTTPException(404, "No verified account uses that email address.")
    try:
        other = auth.get_user_by_email(email)
    except auth.UserNotFoundError as exc:
        raise not_found from exc
    except ValueError as exc:
        raise HTTPException(422, "Enter a valid email address.") from exc
    if other.uid == uid:
        raise HTTPException(400, "That's your own email address.")
    if not other.email_verified or other.disabled:
        raise not_found

    participants = sorted([uid, other.uid])
    conversation_id = hashlib.sha256("\n".join(participants).encode()).hexdigest()
    ref = _conversation_ref(conversation_id)
    me = auth.get_user(uid)

    @firestore.transactional
    def create_if_missing(transaction):
        if ref.get(transaction=transaction).exists:
            return
        transaction.set(
            ref,
            {
                "participants": participants,
                "people": {uid: _person(me), other.uid: _person(other)},
                "createdBy": uid,
                "updatedAt": firestore.SERVER_TIMESTAMP,
                "lastMessage": None,
                "unread": {uid: 0, other.uid: 0},
                "lastReadAt": {},
                "blockedBy": [],
            },
        )

    create_if_missing(db().transaction())
    return conversation_id


def send_message(uid: str, conversation_id: str, message_id: str, text: str) -> None:
    """Store a message. Retrying with the same message_id is harmless."""
    ref = _conversation_ref(conversation_id)
    message_ref = ref.collection("messages").document(message_id)

    @firestore.transactional
    def send(transaction):
        conversation = _load(ref, uid, transaction)
        existing = message_ref.get(transaction=transaction)
        if existing.exists:
            if existing.get("senderId") != uid:
                raise HTTPException(409, "Message id already used.")
            return
        if conversation["blockedBy"]:
            raise HTTPException(403, "Messages can't be sent in this conversation.")

        recipient = next(p for p in conversation["participants"] if p != uid)
        message = {"senderId": uid, "text": text, "createdAt": firestore.SERVER_TIMESTAMP}
        transaction.set(message_ref, message)
        transaction.update(
            ref,
            {
                "lastMessage": {**message, "text": text[:PREVIEW_LENGTH]},
                "updatedAt": firestore.SERVER_TIMESTAMP,
                db().field_path("unread", recipient): firestore.Increment(1),
            },
        )

    send(db().transaction())


def mark_read(uid: str, conversation_id: str) -> None:
    ref = _conversation_ref(conversation_id)
    _load(ref, uid)
    ref.update(
        {
            db().field_path("unread", uid): 0,
            db().field_path("lastReadAt", uid): firestore.SERVER_TIMESTAMP,
        }
    )


def set_blocked(uid: str, conversation_id: str, blocked: bool) -> None:
    ref = _conversation_ref(conversation_id)
    _load(ref, uid)
    change = firestore.ArrayUnion if blocked else firestore.ArrayRemove
    ref.update({"blockedBy": change([uid])})
