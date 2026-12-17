"""Tests for the ElevenLabs client."""

from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from pydantic import SecretStr

from plaindr.clients import elevenlabs
from plaindr.clients.elevenlabs import ElevenLabsError, create_signed_url


def _settings(key: str = "el-key") -> Any:
    return SimpleNamespace(
        elevenlabs_api_key=SecretStr(key), elevenlabs_agent_id="agent_1"
    )


def _serve(
    monkeypatch: pytest.MonkeyPatch, handler: Any
) -> list[httpx.Request]:
    """Answer the client's requests with ``handler``; returns them."""
    seen: list[httpx.Request] = []

    def respond(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    real_client = httpx.Client
    monkeypatch.setattr(
        elevenlabs.httpx,
        "Client",
        lambda **kw: real_client(transport=httpx.MockTransport(respond), **kw),
    )
    return seen


def test_requests_a_signed_url_for_the_configured_agent(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen = _serve(
        monkeypatch,
        lambda r: httpx.Response(200, json={"signed_url": "wss://signed"}),
    )
    assert create_signed_url(_settings()) == "wss://signed"
    assert seen[0].url.params["agent_id"] == "agent_1"
    assert seen[0].headers["xi-api-key"] == "el-key"


def test_missing_key_fails_without_calling_elevenlabs(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen = _serve(monkeypatch, lambda r: httpx.Response(200, json={}))
    with pytest.raises(ElevenLabsError, match="ELEVENLABS_API_KEY"):
        create_signed_url(_settings(key=""))
    assert seen == []


def _unreachable(request: httpx.Request) -> httpx.Response:
    raise httpx.ConnectError("no route", request=request)


@pytest.mark.parametrize(
    "handler",
    [
        lambda r: httpx.Response(401, json={"detail": "bad key"}),
        lambda r: httpx.Response(200, json={"unexpected": True}),
        lambda r: httpx.Response(200, text="<html>"),
        _unreachable,
    ],
    ids=["rejected", "missing-url", "not-json", "unreachable"],
)
def test_upstream_problems_raise_one_error_type(
    monkeypatch: pytest.MonkeyPatch, handler: Any
) -> None:
    _serve(monkeypatch, handler)
    with pytest.raises(ElevenLabsError):
        create_signed_url(_settings())
