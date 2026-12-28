"""HTTP layer: the JSON API and the static web client."""

from pathlib import Path as FilePath
from typing import Annotated
from uuid import UUID

from fastapi import Depends, FastAPI, Path, Request
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, StringConstraints

from . import chat
from .firebase import USING_EMULATORS, WEB_CONFIG
from .security import CurrentUid, RateLimiter

app = FastAPI(title="myChat", docs_url=None, redoc_url=None, openapi_url=None)

# Looking people up by email reveals who has an account, so keep it slow.
limit_lookups = RateLimiter(limit=20, seconds=3600)
limit_messages = RateLimiter(limit=30, seconds=30)
limit_updates = RateLimiter(limit=120, seconds=60)

ConversationId = Annotated[str, Path(pattern=r"^[0-9a-f]{64}$")]

_connect = "'self' https://*.googleapis.com"
if USING_EMULATORS:
    _connect += " http://127.0.0.1:* http://localhost:*"
CONTENT_SECURITY_POLICY = (
    "default-src 'none'; script-src 'self' https://www.gstatic.com; style-src 'self'; "
    f"img-src 'self' data:; connect-src {_connect}; "
    "base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["Content-Security-Policy"] = CONTENT_SECURITY_POLICY
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    # Revalidate so a deploy never leaves browsers on a stale client.
    response.headers["Cache-Control"] = "no-cache"
    return response


class NewConversation(BaseModel):
    email: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=254)]


class NewMessage(BaseModel):
    id: UUID
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/config")
def config():
    return WEB_CONFIG


@app.post("/api/conversations", dependencies=[Depends(limit_lookups)])
def start_conversation(body: NewConversation, uid: CurrentUid):
    return {"id": chat.start_conversation(uid, body.email)}


@app.post(
    "/api/conversations/{conversation_id}/messages",
    status_code=204,
    dependencies=[Depends(limit_messages)],
)
def send_message(conversation_id: ConversationId, body: NewMessage, uid: CurrentUid):
    chat.send_message(uid, conversation_id, str(body.id), body.text)


@app.post(
    "/api/conversations/{conversation_id}/read",
    status_code=204,
    dependencies=[Depends(limit_updates)],
)
def mark_read(conversation_id: ConversationId, uid: CurrentUid):
    chat.mark_read(uid, conversation_id)


@app.put(
    "/api/conversations/{conversation_id}/block",
    status_code=204,
    dependencies=[Depends(limit_updates)],
)
def block(conversation_id: ConversationId, uid: CurrentUid):
    chat.set_blocked(uid, conversation_id, True)


@app.delete(
    "/api/conversations/{conversation_id}/block",
    status_code=204,
    dependencies=[Depends(limit_updates)],
)
def unblock(conversation_id: ConversationId, uid: CurrentUid):
    chat.set_blocked(uid, conversation_id, False)


app.mount("/", StaticFiles(directory=FilePath(__file__).parent.parent / "static", html=True))
