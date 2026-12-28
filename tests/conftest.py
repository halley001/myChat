import os

import httpx
import pytest

# Never let the suite, which wipes all data, reach a real project.
if not (os.getenv("FIRESTORE_EMULATOR_HOST") and os.getenv("FIREBASE_AUTH_EMULATOR_HOST")):
    pytest.exit("Run the tests through the Firebase emulators. See README.md.", returncode=2)

from fastapi.testclient import TestClient
from firebase_admin import auth

from app import main
from app.firebase import FIRESTORE_EMULATOR, PROJECT_ID

AUTH_URL = f"http://{os.environ['FIREBASE_AUTH_EMULATOR_HOST']}"
FIRESTORE_URL = f"http://{FIRESTORE_EMULATOR}"
DOCUMENTS = f"{FIRESTORE_URL}/v1/projects/{PROJECT_ID}/databases/(default)/documents"


class User:
    def __init__(self, client: TestClient, name: str, verified: bool = True):
        self.client = client
        self.email = f"{name.lower()}@example.com"
        self.uid = auth.create_user(
            email=self.email, password="password123", display_name=name, email_verified=verified
        ).uid
        response = httpx.post(
            f"{AUTH_URL}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo",
            json={"email": self.email, "password": "password123", "returnSecureToken": True},
        )
        self.headers = {"Authorization": f"Bearer {response.raise_for_status().json()['idToken']}"}

    def api(self, method: str, path: str, json=None):
        return self.client.request(method, f"/api{path}", json=json, headers=self.headers)

    def firestore(self, method: str, path: str, json=None):
        """Talk to Firestore as a browser would, subject to firestore.rules."""
        return httpx.request(method, f"{DOCUMENTS}{path}", json=json, headers=self.headers)


@pytest.fixture(autouse=True)
def clean_slate():
    httpx.delete(f"{AUTH_URL}/emulator/v1/projects/{PROJECT_ID}/accounts").raise_for_status()
    httpx.delete(
        f"{FIRESTORE_URL}/emulator/v1/projects/{PROJECT_ID}/databases/(default)/documents"
    ).raise_for_status()
    for limiter in (main.limit_lookups, main.limit_messages, main.limit_updates):
        limiter._hits.clear()


@pytest.fixture
def client():
    return TestClient(main.app)


@pytest.fixture
def ann(client):
    return User(client, "Ann")


@pytest.fixture
def ben(client):
    return User(client, "Ben")


@pytest.fixture
def eve(client):
    return User(client, "Eve")


@pytest.fixture
def unverified(client):
    return User(client, "Una", verified=False)


@pytest.fixture
def chat_id(ann, ben):
    return ann.api("POST", "/conversations", {"email": ben.email}).json()["id"]
