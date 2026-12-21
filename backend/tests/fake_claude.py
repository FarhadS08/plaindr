"""A stand-in for Claude behind the real SDK, so tests see real requests."""

import json

import anthropic
import httpx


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
