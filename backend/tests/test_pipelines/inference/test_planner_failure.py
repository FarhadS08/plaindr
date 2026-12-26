"""If Claude is unavailable while documents are chosen, the answer says so.

It used to say that no policy covers the question.
"""

import json
from unittest.mock import MagicMock

import anthropic
import httpx
import pytest

from plaindr.models.policy import PolicyDocument
from plaindr.pipelines.inference import planner, retriever, voice

_REQUEST = httpx.Request("POST", "https://api.anthropic.com/v1/messages")
_RATE_LIMITED = anthropic.RateLimitError(
    "slow down", response=httpx.Response(429, request=_REQUEST), body=None
)
_UNREACHABLE = anthropic.APIConnectionError(request=_REQUEST)

_QUESTION = "Which tools let users opt out of training?"


@pytest.fixture
def store(policy_document: PolicyDocument) -> MagicMock:
    """A library in which the question names no company."""
    store = MagicMock()
    store.select_policies.return_value = []
    store.list_policies.return_value = [policy_document]
    return store


def _planner_raises(monkeypatch: pytest.MonkeyPatch, error: Exception) -> None:
    def fail(*_args: object) -> list[str]:
        raise error

    monkeypatch.setattr(planner, "_ask_planner", fail)


@pytest.mark.parametrize(
    ("error", "expected"),
    [
        (_RATE_LIMITED, "temporarily rate-limited"),
        (_UNREACHABLE, "Couldn't reach the AI service"),
    ],
)
def test_written_answer(
    monkeypatch: pytest.MonkeyPatch,
    store: MagicMock,
    error: Exception,
    expected: str,
) -> None:
    _planner_raises(monkeypatch, error)
    result = retriever.query(_QUESTION, MagicMock(), store)
    assert expected in result.answer
    assert (result.sources, result.confidence) == ([], "none")


def test_streamed_answer(monkeypatch: pytest.MonkeyPatch, store: MagicMock) -> None:
    _planner_raises(monkeypatch, _RATE_LIMITED)
    chunks = retriever.query_stream(_QUESTION, MagicMock(), store)
    events = [json.loads(c.removeprefix("data: "))["type"] for c in chunks]
    assert events == ["error", "done"]


def test_spoken_answer(monkeypatch: pytest.MonkeyPatch, store: MagicMock) -> None:
    """The voice endpoint turns the exception into a 503."""
    _planner_raises(monkeypatch, _RATE_LIMITED)
    with pytest.raises(anthropic.RateLimitError):
        voice.query_voice(_QUESTION, MagicMock(), store)


def test_nothing_fitting_is_still_said(
    monkeypatch: pytest.MonkeyPatch, store: MagicMock
) -> None:
    monkeypatch.setattr(planner, "_ask_planner", lambda *_: [])
    result = retriever.query(_QUESTION, MagicMock(), store)
    assert "couldn't find relevant policy information" in result.answer
