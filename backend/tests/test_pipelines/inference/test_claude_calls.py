"""What the backend actually sends to Claude, through the real SDK."""

import json
from types import SimpleNamespace

import anthropic
import httpx
import pytest
from pydantic import SecretStr

from plaindr.pipelines.inference import analyzer, retriever

SETTINGS = SimpleNamespace(anthropic_api_key=SecretStr("test-key"))

THINKING = {"type": "thinking", "thinking": "", "signature": "s"}


class FakeClaude:
    """Records each request and answers with the given content."""

    def __init__(self) -> None:
        self.sent: dict = {}
        self.content: list[dict] = [{"type": "text", "text": "hello"}]
        self.stop_reason = "end_turn"

    def client(self, *_args: object, **_kwargs: object) -> anthropic.Anthropic:
        return self._real(
            api_key="test-key",
            max_retries=0,
            http_client=httpx.Client(transport=httpx.MockTransport(self._reply)),
        )

    _real = anthropic.Anthropic

    def _reply(self, request: httpx.Request) -> httpx.Response:
        self.sent = json.loads(request.content)
        message = {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "model": self.sent["model"],
            "stop_sequence": None,
            "usage": {"input_tokens": 1, "output_tokens": 1},
        }
        if not self.sent.get("stream"):
            message |= {"content": self.content, "stop_reason": self.stop_reason}
            return httpx.Response(200, json=message)

        events: list[dict] = [
            {
                "type": "message_start",
                "message": message | {"content": [], "stop_reason": None},
            }
        ]
        for i, block in enumerate(self.content):
            events += [
                {
                    "type": "content_block_start",
                    "index": i,
                    "content_block": {"type": "text", "text": ""},
                },
                {
                    "type": "content_block_delta",
                    "index": i,
                    "delta": {"type": "text_delta", "text": block["text"]},
                },
                {"type": "content_block_stop", "index": i},
            ]
        events += [
            {
                "type": "message_delta",
                "delta": {"stop_reason": self.stop_reason, "stop_sequence": None},
                "usage": {"output_tokens": 1},
            },
            {"type": "message_stop"},
        ]
        body = "".join(
            f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events
        )
        return httpx.Response(
            200, text=body, headers={"content-type": "text/event-stream"}
        )


@pytest.fixture
def claude(monkeypatch: pytest.MonkeyPatch) -> FakeClaude:
    fake = FakeClaude()
    monkeypatch.setattr(retriever, "_anthropic_client", fake.client)
    monkeypatch.setattr(analyzer.anthropic, "Anthropic", fake.client)
    return fake


def test_written_answers_use_a_model_that_still_exists(claude: FakeClaude) -> None:
    assert retriever._generate_answer("q", SETTINGS) == "hello"
    assert claude.sent["model"] == "claude-sonnet-5-5"
    # Thinking would delay the answer and use up its token limit.
    assert claude.sent["thinking"] == {"type": "between_tools"}


def test_streamed_answers_use_a_model_that_still_exists(claude: FakeClaude) -> None:
    assert "".join(retriever._stream_answer("q", SETTINGS)) == "hello"
    assert claude.sent["model"] == "claude-sonnet-5-5"
    assert claude.sent["thinking"] == {"type": "between_tools"}


def test_voice_model_gets_no_setting_it_rejects(claude: FakeClaude) -> None:
    retriever._generate_answer("q", SETTINGS, model=retriever._VOICE_MODEL)
    assert "thinking" not in claude.sent


def test_declined_question_is_not_a_blank_answer(claude: FakeClaude) -> None:
    claude.content, claude.stop_reason = [], "refusal"
    assert retriever._generate_answer("q", SETTINGS) == retriever._DECLINED
    assert list(retriever._stream_answer("q", SETTINGS)) == [retriever._DECLINED]


def test_change_summaries_skip_thinking_blocks(claude: FakeClaude) -> None:
    claude.content = [THINKING, {"type": "text", "text": "{}"}]
    assert analyzer._call_anthropic("diff", SETTINGS) == "{}"
    assert claude.sent["model"] == "claude-sonnet-5-5"


def test_change_summaries_have_room_to_finish(claude: FakeClaude) -> None:
    """At 1536 tokens, 2 of 3 real analyses were cut off and thrown away."""
    claude.content = [{"type": "text", "text": "{}"}]
    analyzer._call_anthropic("diff", SETTINGS)
    assert claude.sent["max_tokens"] >= 8000


@pytest.mark.parametrize("reason", ["max_tokens", "refusal"])
def test_unfinished_change_summary_says_why(claude: FakeClaude, reason: str) -> None:
    claude.content = [{"type": "text", "text": '{"summary": "cut o'}]
    claude.stop_reason = reason
    with pytest.raises(RuntimeError, match=reason):
        analyzer._call_anthropic("diff", SETTINGS)
