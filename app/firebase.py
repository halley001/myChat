"""Firebase setup: Admin SDK, Firestore client and the browser's web config."""

import os
from functools import lru_cache

import firebase_admin
from google.cloud import firestore

AUTH_EMULATOR = os.getenv("FIREBASE_AUTH_EMULATOR_HOST")
FIRESTORE_EMULATOR = os.getenv("FIRESTORE_EMULATOR_HOST")
USING_EMULATORS = bool(AUTH_EMULATOR and FIRESTORE_EMULATOR)

if bool(AUTH_EMULATOR) != bool(FIRESTORE_EMULATOR):
    # A half-emulated setup would mix test accounts with real data.
    raise RuntimeError("Set both Firebase emulator hosts, or neither.")


def _setting(name: str, emulator_default: str) -> str:
    value = os.getenv(name) or (emulator_default if USING_EMULATORS else None)
    if not value:
        raise RuntimeError(f"{name} is not set. See .env.example.")
    return value


PROJECT_ID = _setting("FIREBASE_PROJECT_ID", os.getenv("GCLOUD_PROJECT", "demo-mychat"))

WEB_CONFIG = {
    "firebase": {
        "projectId": PROJECT_ID,
        "apiKey": _setting("FIREBASE_API_KEY", "demo-key"),
        "authDomain": _setting("FIREBASE_AUTH_DOMAIN", "localhost"),
        "appId": _setting("FIREBASE_APP_ID", "demo-app"),
    },
    "emulators": (
        {"auth": AUTH_EMULATOR, "firestore": FIRESTORE_EMULATOR} if USING_EMULATORS else None
    ),
}

firebase_admin.initialize_app(options={"projectId": PROJECT_ID})


@lru_cache
def db() -> firestore.Client:
    # The Firestore client is used directly because, unlike the Admin SDK
    # wrapper, it needs no credentials when talking to the emulator.
    return firestore.Client(project=PROJECT_ID)
