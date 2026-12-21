"""What the backend actually sends to Claude, through the real SDK."""

import json
from types import SimpleNamespace

import pytest
from pydantic import SecretStr

from plaindr.models.diff import PolicyChangeAnalysis
from plaindr.pipelines.inference import analyzer
from plaindr.pipelines.inference.claude import DECLINED, generate_answer, stream_answer
from tests.fake_claude import FakeClaude

SETTINGS = SimpleNamespace(anthropic_api_key=SecretStr("test-key"))

THINKING = {"type": "thinking", "thinking": "", "signature": "s"}


def test_written_answers_use_a_model_that_still_exists(claude: FakeClaude) -> None:
    assert generate_answer("q", SETTINGS, system="s") == "hello"
    assert claude.sent["model"] == "claude-sonnet-5-5"
    # Thinking would delay the answer and use up its token limit.
    assert claude.sent["thinking"] == {"type": "between_tools"}


def test_streamed_answers_use_a_model_that_still_exists(claude: FakeClaude) -> None:
    assert "".join(stream_answer("q", SETTINGS, system="s")) == "hello"
    assert claude.sent["model"] == "claude-sonnet-5-5"
    assert claude.sent["thinking"] == {"type": "between_tools"}


def test_declined_question_is_not_a_blank_answer(claude: FakeClaude) -> None:
    claude.content, claude.stop_reason = [], "refusal"
    assert generate_answer("q", SETTINGS, system="s") == DECLINED
    assert list(stream_answer("q", SETTINGS, system="s")) == [DECLINED]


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


ANSWER = {
    "summary": "Data is kept longer.",
    "key_changes": [],
    "consequences": "More exposure.",
    "risk_level": "medium",
    "policy_changed": True,
}


def _analyze(diff_text: str) -> PolicyChangeAnalysis:
    return analyzer.analyze_policy_change(
        "Acme", "privacy", None, None, diff_text, SETTINGS
    )


def test_change_summaries_are_forced_into_the_right_shape(claude: FakeClaude) -> None:
    """Claude wrote a remark before its JSON, and the summary was lost."""
    claude.content = [{"type": "text", "text": json.dumps(ANSWER)}]
    assert _analyze("-30 days\n+90 days").risk_level == "medium"

    schema = claude.sent["output_config"]["format"]["schema"]
    assert set(schema["required"]) == set(ANSWER)
    assert schema["properties"]["risk_level"]["enum"] == [
        "low", "medium", "high", "critical",
    ]


def test_claude_sees_both_sides_of_a_complete_rewrite(claude: FakeClaude) -> None:
    """Only the first 15,000 characters were sent: all removals, no additions."""
    claude.content = [{"type": "text", "text": json.dumps(ANSWER)}]
    _analyze("\n".join(["-old clause"] * 5000 + ["+new clause"] * 5000))
    sent = claude.sent["messages"][0]["content"]
    assert sent.count("-old clause") == sent.count("+new clause") == 5000


def test_a_gigantic_change_is_cut_in_the_middle_and_says_so(claude: FakeClaude) -> None:
    claude.content = [{"type": "text", "text": json.dumps(ANSWER)}]
    _analyze("\n".join(["-old clause"] * 50_000 + ["+new clause"] * 50_000))
    sent = claude.sent["messages"][0]["content"]
    assert len(sent) < 250_000
    assert "-old clause" in sent and "+new clause" in sent
    assert "left out" in sent


def test_analyses_saved_before_the_cosmetic_check_still_load() -> None:
    old = {k: v for k, v in ANSWER.items() if k != "policy_changed"}
    assert PolicyChangeAnalysis.model_validate(old).policy_changed is True
