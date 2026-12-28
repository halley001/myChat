from uuid import uuid4

import pytest

from app import main
from app.firebase import db


def send(user, chat_id, text="hello", message_id=None):
    return user.api(
        "POST", f"/conversations/{chat_id}/messages", {"id": message_id or str(uuid4()), "text": text}
    )


def conversation(chat_id):
    return db().collection("conversations").document(chat_id).get().to_dict()


def message_texts(chat_id):
    found = db().collection("conversations").document(chat_id).collection("messages").stream()
    return [m.get("text") for m in found]


def test_requires_a_valid_token(client):
    body = {"email": "x@example.com"}
    assert client.post("/api/conversations", json=body).status_code == 401
    bad = {"Authorization": "Bearer nonsense"}
    assert client.post("/api/conversations", json=body, headers=bad).status_code == 401


def test_unverified_user_cannot_start_a_chat(unverified, ben):
    assert unverified.api("POST", "/conversations", {"email": ben.email}).status_code == 403


def test_both_people_get_the_same_conversation(ann, ben, chat_id):
    again = ben.api("POST", "/conversations", {"email": f"  {ann.email.upper()} "})
    assert again.json()["id"] == chat_id
    stored = conversation(chat_id)
    assert set(stored["participants"]) == {ann.uid, ben.uid}
    assert stored["createdBy"] == ann.uid
    assert stored["people"][ben.uid] == {"name": "Ben", "email": ben.email}


def test_reopening_a_conversation_keeps_its_state(ann, ben, chat_id):
    send(ann, chat_id, "keep me")
    ben.api("POST", "/conversations", {"email": ann.email})
    assert conversation(chat_id)["lastMessage"]["text"] == "keep me"


def test_unknown_and_unverified_people_look_the_same(ann, unverified):
    unknown = ann.api("POST", "/conversations", {"email": "nobody@example.com"})
    pending = ann.api("POST", "/conversations", {"email": unverified.email})
    assert unknown.status_code == pending.status_code == 404
    assert unknown.json() == pending.json()


@pytest.mark.parametrize("email, status", [("ann@example.com", 400), ("not-an-email", 422)])
def test_rejects_own_and_malformed_email(ann, email, status):
    assert ann.api("POST", "/conversations", {"email": email}).status_code == status


def test_sending_updates_preview_and_unread(ann, ben, chat_id):
    assert send(ann, chat_id, "  first  ").status_code == 204
    assert send(ann, chat_id, "x" * 500).status_code == 204
    stored = conversation(chat_id)
    assert stored["unread"] == {ann.uid: 0, ben.uid: 2}
    assert stored["lastMessage"]["text"] == "x" * 120
    assert sorted(message_texts(chat_id)) == ["first", "x" * 500]


def test_retrying_a_send_does_not_duplicate(ann, ben, chat_id):
    message_id = str(uuid4())
    assert send(ann, chat_id, message_id=message_id).status_code == 204
    assert send(ann, chat_id, message_id=message_id).status_code == 204
    assert conversation(chat_id)["unread"][ben.uid] == 1
    assert send(ben, chat_id, "overwrite", message_id).status_code == 409
    assert message_texts(chat_id) == ["hello"]


@pytest.mark.parametrize("text", ["", "   \n ", "x" * 4001])
def test_rejects_empty_and_oversized_messages(ann, chat_id, text):
    assert send(ann, chat_id, text).status_code == 422


def test_reading_clears_only_your_own_unread(ann, ben, chat_id):
    send(ann, chat_id)
    send(ben, chat_id)
    assert ben.api("POST", f"/conversations/{chat_id}/read").status_code == 204
    stored = conversation(chat_id)
    assert stored["unread"] == {ann.uid: 1, ben.uid: 0}
    assert set(stored["lastReadAt"]) == {ben.uid}


def test_outsiders_cannot_touch_a_conversation(eve, chat_id):
    path = f"/conversations/{chat_id}"
    assert send(eve, chat_id).status_code == 404
    assert eve.api("POST", f"{path}/read").status_code == 404
    assert eve.api("PUT", f"{path}/block").status_code == 404
    assert eve.api("DELETE", f"{path}/block").status_code == 404
    assert send(eve, "0" * 64).json() == send(eve, chat_id).json()


def test_block_stops_both_sides_and_only_the_blocker_can_lift_it(ann, ben, chat_id):
    path = f"/conversations/{chat_id}/block"
    assert ben.api("PUT", path).status_code == 204
    assert send(ann, chat_id).status_code == 403
    assert send(ben, chat_id).status_code == 403
    ann.api("DELETE", path)
    ann.api("POST", "/conversations", {"email": ben.email})
    assert send(ann, chat_id).status_code == 403
    ben.api("DELETE", path)
    assert send(ann, chat_id).status_code == 204


def test_messages_are_rate_limited_per_user(ann, ben, chat_id):
    statuses = [send(ann, chat_id).status_code for _ in range(main.limit_messages.limit + 1)]
    assert set(statuses[:-1]) == {204}
    assert statuses[-1] == 429
    assert send(ben, chat_id).status_code == 204


def test_serves_the_client_with_security_headers(client):
    page = client.get("/")
    assert "myChat" in page.text
    assert "default-src 'none'" in page.headers["content-security-policy"]
    assert client.get("/api/config").json()["firebase"]["projectId"]
