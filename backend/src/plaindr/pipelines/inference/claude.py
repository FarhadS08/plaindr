"""The calls to Claude that answer questions."""

from collections.abc import Iterator
from functools import lru_cache
from typing import Any

import anthropic

from plaindr.config import Settings

ANSWER_MODEL = "claude-sonnet-5-5"
DECLINED = "I can't answer that question."


@lru_cache(maxsize=4)
def _client(api_key: str) -> anthropic.Anthropic:
    """Reuse one client: a new TLS connection per question is slow."""
    return anthropic.Anthropic(api_key=api_key)


def claude_client(settings: Settings) -> anthropic.Anthropic:
    return _client(settings.anthropic_api_key.get_secret_value())


def cached_text(text: str) -> dict[str, Any]:
    """Mark a prompt block that stays the same across requests.

    Everything up to it costs 90% less and loads faster for five minutes.
    """
    return {"type": "text", "text": text, "cache_control": {"type": "ephemeral"}}


def _thinking_off(model: str) -> dict[str, Any]:
    """Keep the answer model from thinking first.

    Thinking would delay the answer and use up its token limit. The voice
    model doesn't think by default and rejects this setting.
    """
    if model == ANSWER_MODEL:
        return {"thinking": {"type": "between_tools"}}
    return {}


def _request(prompt: str, system: str, model: str, max_tokens: int) -> dict[str, Any]:
    return {
        "model": model,
        "max_tokens": max_tokens,
        "system": [cached_text(system)],
        "messages": [{"role": "user", "content": prompt}],
        **_thinking_off(model),
    }


def generate_answer(
    prompt: str,
    settings: Settings,
    *,
    system: str,
    model: str = ANSWER_MODEL,
    max_tokens: int = 3072,
) -> str:
    """Answer in one piece."""
    response = claude_client(settings).messages.create(
        **_request(prompt, system, model, max_tokens)
    )
    if response.stop_reason == "refusal":
        return DECLINED
    return "".join(b.text for b in response.content if b.type == "text")


def stream_answer(
    prompt: str,
    settings: Settings,
    *,
    system: str,
    model: str = ANSWER_MODEL,
    max_tokens: int = 3072,
) -> Iterator[str]:
    """Answer piece by piece, as Claude writes."""
    with claude_client(settings).messages.stream(
        **_request(prompt, system, model, max_tokens)
    ) as stream:
        yield from stream.text_stream
        if stream.get_final_message().stop_reason == "refusal":
            yield DECLINED
