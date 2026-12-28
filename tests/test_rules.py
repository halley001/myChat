"""firestore.rules, exercised with real user tokens over Firestore's REST API."""

from uuid import uuid4

import httpx
import pytest
from firebase_admin import auth

from .conftest import DOCUMENTS


@pytest.fixture
def message_path(ann, chat_id):
    message_id = str(uuid4())
    body = {"id": message_id, "text": "secret"}
    assert ann.api("POST", f"/conversations/{chat_id}/messages", body).status_code == 204
    return f"/conversations/{chat_id}/messages/{message_id}"


def query_as(user, uid):
    """List the conversations of `uid`, the way the web client does."""
    return user.firestore("POST", ":runQuery", {"structuredQuery": {
        "from": [{"collectionId": "conversations"}],
        "where": {"fieldFilter": {
            "field": {"fieldPath": "participants"},
            "op": "ARRAY_CONTAINS",
            "value": {"stringValue": uid},
        }},
    }})


def test_participants_can_read(ann, ben, chat_id, message_path):
    for user in (ann, ben):
        assert user.firestore("GET", f"/conversations/{chat_id}").status_code == 200
        assert user.firestore("GET", message_path).status_code == 200
        assert user.firestore("GET", f"/conversations/{chat_id}/messages").status_code == 200
        assert len(query_as(user, user.uid).json()) == 1


def test_outsiders_cannot_read(ann, eve, chat_id, message_path):
    assert eve.firestore("GET", f"/conversations/{chat_id}").status_code == 403
    assert eve.firestore("GET", message_path).status_code == 403
    assert eve.firestore("GET", f"/conversations/{chat_id}/messages").status_code == 403
    assert eve.firestore("GET", "/conversations").status_code == 403
    assert query_as(eve, ann.uid).status_code == 403


def test_anonymous_cannot_read(chat_id, message_path):
    assert httpx.get(f"{DOCUMENTS}/conversations/{chat_id}").status_code == 403
    assert httpx.get(f"{DOCUMENTS}{message_path}").status_code == 403


def test_participant_with_unverified_email_cannot_read(client, ann, unverified):
    auth.update_user(unverified.uid, email_verified=True)
    chat_id = ann.api("POST", "/conversations", {"email": unverified.email}).json()["id"]
    # Their token was issued before verification.
    assert unverified.firestore("GET", f"/conversations/{chat_id}").status_code == 403


def test_nobody_can_write_directly(ann, chat_id, message_path):
    fields = {"fields": {"text": {"stringValue": "forged"}}}
    assert ann.firestore("PATCH", message_path, fields).status_code == 403
    assert ann.firestore("DELETE", message_path).status_code == 403
    assert ann.firestore("POST", f"/conversations/{chat_id}/messages", fields).status_code == 403
    assert ann.firestore("PATCH", f"/conversations/{chat_id}", fields).status_code == 403
    assert ann.firestore("POST", "/conversations", fields).status_code == 403
