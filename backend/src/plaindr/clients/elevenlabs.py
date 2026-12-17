"""ElevenLabs Agents client: lets a browser join one conversation.

The agent is private, so joining takes a signed URL that only the API key
can create. The key never leaves the backend.
"""

import httpx

from plaindr.config import Settings

_SIGNED_URL_ENDPOINT = (
    "https://api.elevenlabs.io/v1/convai/conversation/get-signed-url"
)
_TIMEOUT_S = 10.0


class ElevenLabsError(Exception):
    """ElevenLabs is misconfigured, unreachable, or refused the request."""


def create_signed_url(settings: Settings) -> str:
    """Return a short-lived WebSocket URL for one conversation."""
    api_key = settings.elevenlabs_api_key.get_secret_value()
    if not api_key:
        raise ElevenLabsError("ELEVENLABS_API_KEY is not set")
    try:
        with httpx.Client(timeout=_TIMEOUT_S) as client:
            response = client.get(
                _SIGNED_URL_ENDPOINT,
                params={"agent_id": settings.elevenlabs_agent_id},
                headers={"xi-api-key": api_key},
            )
        response.raise_for_status()
        return response.json()["signed_url"]
    except (httpx.HTTPError, ValueError, KeyError) as exc:
        raise ElevenLabsError(f"Could not create a signed URL: {exc!r}") from exc
