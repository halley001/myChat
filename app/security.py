"""Request authentication and rate limiting."""

import time
from collections import deque
from threading import Lock
from typing import Annotated

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from firebase_admin import auth, exceptions

_bearer = HTTPBearer(auto_error=False)


def current_uid(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> str:
    """Return the caller's uid, requiring a valid token and a verified email."""
    if credentials is None:
        raise HTTPException(401, "Sign in to continue.")
    try:
        claims = auth.verify_id_token(credentials.credentials, clock_skew_seconds=10)
    except auth.CertificateFetchError as exc:
        raise HTTPException(503, "Sign-in could not be checked. Try again.") from exc
    except (ValueError, exceptions.FirebaseError) as exc:
        raise HTTPException(401, "Your session has expired. Sign in again.") from exc
    if not claims.get("email_verified"):
        raise HTTPException(403, "Verify your email address first.")
    return claims["uid"]


CurrentUid = Annotated[str, Depends(current_uid)]


class RateLimiter:
    """Sliding-window limit per user, held in this process's memory."""

    def __init__(self, limit: int, seconds: float):
        self.limit = limit
        self.seconds = seconds
        self._hits: dict[str, deque[float]] = {}
        self._lock = Lock()

    def __call__(self, uid: CurrentUid) -> None:
        now = time.monotonic()
        with self._lock:
            if len(self._hits) > 10_000:
                self._hits = {
                    key: hits for key, hits in self._hits.items() if hits[-1] > now - self.seconds
                }
            hits = self._hits.setdefault(uid, deque())
            while hits and hits[0] <= now - self.seconds:
                hits.popleft()
            if len(hits) >= self.limit:
                raise HTTPException(429, "You're doing that too often. Wait a moment.")
            hits.append(now)
