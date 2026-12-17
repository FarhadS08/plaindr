"""Voice router: the two calls the browser makes for an ElevenLabs agent.

Flow:
  Browser -> /voice/session -> signed URL -> browser talks to ElevenLabs
  User asks -> agent calls its `lookup_policy` tool in the browser
    -> /voice/lookup (RAG as the signed-in user) -> agent speaks the answer

ElevenLabs handles listening, turn-taking and speech. Lookups go through the
browser rather than a webhook so they carry the user's own sign-in, which is
what scopes answers to their documents.
"""

import logging
import re
import time

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from plaindr.api.dependencies import (
    get_policy_store,
    get_settings,
    get_table_client,
    require_user,
)
from plaindr.api.rate_limit import SlidingWindowLimiter
from plaindr.clients.elevenlabs import ElevenLabsError, create_signed_url
from plaindr.clients.policy_store import PolicyStore
from plaindr.clients.supabase_table import SupabaseTableClient
from plaindr.config import Settings
from plaindr.pipelines.inference.retriever import query_voice

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/voice", tags=["voice"])

# Per user. Each session and lookup spends paid credits.
_session_limiter = SlidingWindowLimiter(limit=10, window_seconds=60.0)
_lookup_limiter = SlidingWindowLimiter(limit=30, window_seconds=60.0)


class SessionResponse(BaseModel):
    signed_url: str


class LookupRequest(BaseModel):
    question: str = Field(..., max_length=2000, min_length=1)
    # Honored only after a membership check.
    organization_id: str | None = Field(None, max_length=64)


class LookupResponse(BaseModel):
    answer: str


@router.post("/session", response_model=SessionResponse)
def start_session(
    user_id: str = Depends(require_user),
    settings: Settings = Depends(get_settings),
) -> SessionResponse:
    """Let a signed-in user join one conversation with the agent."""
    _session_limiter.check(user_id)
    try:
        return SessionResponse(signed_url=create_signed_url(settings))
    except ElevenLabsError as exc:
        logger.error("voice.session failed: %s", exc)
        raise HTTPException(
            status_code=503, detail="Voice is temporarily unavailable."
        ) from exc


@router.post("/lookup", response_model=LookupResponse)
def look_up(
    body: LookupRequest,
    user_id: str = Depends(require_user),
    settings: Settings = Depends(get_settings),
    store: PolicyStore = Depends(get_policy_store),
    table: SupabaseTableClient = Depends(get_table_client),
) -> LookupResponse:
    """Answer a policy question in a form the agent can say aloud."""
    _lookup_limiter.check(user_id)
    if body.organization_id and not table.is_org_member(
        user_id, body.organization_id
    ):
        raise HTTPException(
            status_code=403, detail="Not a member of this organization"
        )

    start = time.monotonic()
    try:
        result = query_voice(
            question=body.question,
            settings=settings,
            store=store,
            user_id=user_id,
            organization_id=body.organization_id,
        )
    except Exception as exc:
        logger.exception("voice.lookup failed")
        raise HTTPException(
            status_code=503, detail="Policy lookup is temporarily unavailable."
        ) from exc
    logger.info(
        "voice.lookup intent=%s sources=%d latency_ms=%d",
        result.intent,
        len(result.sources),
        int((time.monotonic() - start) * 1000),
    )
    # The agent would read "[Source 1]" aloud.
    spoken = re.sub(r"\s*\[Source[^\]]*\]", "", result.answer)
    return LookupResponse(answer=spoken)


@router.get("/health")
def voice_health() -> dict:
    """Health check for the voice integration."""
    return {"status": "ok", "service": "plaindr-voice"}
