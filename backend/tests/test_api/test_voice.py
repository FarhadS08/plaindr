"""Tests for the voice endpoints behind the ElevenLabs agent.

Both endpoints spend paid credits (ElevenLabs, Anthropic) on a public API,
so the tests focus on who gets through and whose documents they can reach.
"""

from collections.abc import Generator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from plaindr.api.app import create_app
from plaindr.api.dependencies import (
    get_policy_store,
    get_settings,
    get_table_client,
)
from plaindr.api.routers import voice
from plaindr.clients.elevenlabs import ElevenLabsError
from plaindr.pipelines.inference.documents import RAGResponse

_AUTH = {"Authorization": "Bearer good-token"}


class _FakeTable:
    """Knows one user, who belongs to one organization."""

    def verify_jwt(self, token: str) -> str | None:
        return "user-1" if token == "good-token" else None

    def is_org_member(self, user_id: str, organization_id: str) -> bool:
        return (user_id, organization_id) == ("user-1", "org-1")


@pytest.fixture
def client() -> Generator[TestClient, None, None]:
    voice._session_limiter._buckets.clear()
    voice._lookup_limiter._buckets.clear()
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: object()
    app.dependency_overrides[get_policy_store] = lambda: object()
    app.dependency_overrides[get_table_client] = _FakeTable
    yield TestClient(app)


@pytest.fixture
def lookups(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    """Replace the RAG call; records the arguments of each lookup."""
    calls: list[dict[str, Any]] = []

    def fake_query_voice(**kwargs: Any) -> RAGResponse:
        calls.append(kwargs)
        return RAGResponse(
            answer="OpenAI keeps it for 30 days.", sources=[], intent="general"
        )

    monkeypatch.setattr(voice, "query_voice", fake_query_voice)
    return calls


def _signed_url(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        voice, "create_signed_url", lambda settings: "wss://signed.example"
    )


# ── Starting a session ───────────────────────────────


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer stolen"}])
def test_session_requires_sign_in(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, headers: dict[str, str]
) -> None:
    _signed_url(monkeypatch)
    res = client.post("/api/voice/session", headers=headers)
    assert res.status_code == 401
    assert "signed_url" not in res.text


def test_session_returns_a_signed_url(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    _signed_url(monkeypatch)
    res = client.post("/api/voice/session", headers=_AUTH)
    assert res.status_code == 200
    assert res.json() == {"signed_url": "wss://signed.example"}


def test_session_failure_hides_upstream_details(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def refuse(settings: object) -> str:
        raise ElevenLabsError("invalid key sk_secret")

    monkeypatch.setattr(voice, "create_signed_url", refuse)
    res = client.post("/api/voice/session", headers=_AUTH)
    assert res.status_code == 503
    assert "sk_secret" not in res.text


def test_session_starts_are_rate_limited(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    _signed_url(monkeypatch)
    monkeypatch.setattr(voice._session_limiter, "limit", 1)
    assert client.post("/api/voice/session", headers=_AUTH).status_code == 200
    assert client.post("/api/voice/session", headers=_AUTH).status_code == 429


# ── Looking up policies ──────────────────────────────


def test_lookup_requires_sign_in(
    client: TestClient, lookups: list[dict[str, Any]]
) -> None:
    res = client.post("/api/voice/lookup", json={"question": "Retention?"})
    assert res.status_code == 401
    assert lookups == []


def test_lookup_answers_as_the_signed_in_user(
    client: TestClient, lookups: list[dict[str, Any]]
) -> None:
    res = client.post(
        "/api/voice/lookup",
        headers=_AUTH,
        json={"question": "How long does OpenAI keep data?"},
    )
    assert res.status_code == 200
    assert res.json() == {"answer": "OpenAI keeps it for 30 days."}
    assert lookups[0]["question"] == "How long does OpenAI keep data?"
    assert lookups[0]["user_id"] == "user-1"
    assert lookups[0]["organization_id"] is None


def test_lookup_uses_an_organization_the_user_belongs_to(
    client: TestClient, lookups: list[dict[str, Any]]
) -> None:
    res = client.post(
        "/api/voice/lookup",
        headers=_AUTH,
        json={"question": "Retention?", "organization_id": "org-1"},
    )
    assert res.status_code == 200
    assert lookups[0]["organization_id"] == "org-1"


def test_lookup_refuses_another_organization(
    client: TestClient, lookups: list[dict[str, Any]]
) -> None:
    res = client.post(
        "/api/voice/lookup",
        headers=_AUTH,
        json={"question": "Retention?", "organization_id": "victim-org"},
    )
    assert res.status_code == 403
    assert lookups == []


def test_lookup_leaves_out_source_labels(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The agent would read "[Source 1]" aloud."""
    answer = "Yes [Source 2], in settings. Teams are opted out. [Source 1, Source 3]"
    monkeypatch.setattr(
        voice,
        "query_voice",
        lambda **_: RAGResponse(answer=answer, sources=[], intent="general"),
    )
    response = client.post(
        "/api/voice/lookup", json={"question": "Can I opt out?"}, headers=_AUTH
    )
    assert response.json() == {
        "answer": "Yes, in settings. Teams are opted out."
    }


def test_lookup_failure_hides_upstream_details(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(**kwargs: Any) -> RAGResponse:
        raise RuntimeError("anthropic 401 sk-ant-secret")

    monkeypatch.setattr(voice, "query_voice", fail)
    res = client.post(
        "/api/voice/lookup", headers=_AUTH, json={"question": "Retention?"}
    )
    assert res.status_code == 503
    assert "sk-ant-secret" not in res.text


def test_lookups_are_rate_limited(
    client: TestClient,
    lookups: list[dict[str, Any]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(voice._lookup_limiter, "limit", 1)
    body = {"question": "Retention?"}
    first = client.post("/api/voice/lookup", headers=_AUTH, json=body)
    second = client.post("/api/voice/lookup", headers=_AUTH, json=body)
    assert (first.status_code, second.status_code) == (200, 429)
    assert len(lookups) == 1


@pytest.mark.parametrize("path", ["tool-call", "tool-call/stream"])
def test_unauthenticated_webhook_endpoints_are_gone(
    client: TestClient, path: str
) -> None:
    res = client.post(f"/api/voice/{path}", json={"question": "Retention?"})
    assert res.status_code == 404
