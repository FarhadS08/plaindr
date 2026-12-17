"""Storage must survive Supabase waking up, and never pass off a failure as "no files".

On 2026-12-13 the weekly job's first two requests were answered with 500 and
544 while Supabase was waking up. 0.2 seconds later everything worked, but the
job had already concluded that there were no policies to check.

On 2026-12-17 the live site started without one change report: the connection
broke while the file was coming in, and that error was not retried.

These tests run the real Supabase library against scripted server answers.
"""

import logging
import socket
import threading
from collections.abc import Iterator
from types import SimpleNamespace

import httpx
import pytest
from h2.exceptions import ProtocolError
from storage3.exceptions import StorageApiError

from plaindr.clients.storage import SupabaseStorageClient


def _error(status: int, code: str, message: str) -> httpx.Response:
    body = {"statusCode": str(status), "error": code, "message": message}
    # Storage reports a missing file as HTTP 400 with the real code in the body.
    return httpx.Response(400 if status == 404 else status, json=body)


WAKING_UP_500 = _error(500, "Internal", "Internal Server Error")
WAKING_UP_544 = _error(544, "DatabaseTimeout", "The connection timed out")
NOT_FOUND = _error(404, "not_found", "Object not found")
FILE_LIST = httpx.Response(200, json=[{"name": "privacy.md", "id": "1"}])
CONTENT = httpx.Response(200, content=b"hello")


class _BreaksHalfway(httpx.SyncByteStream):
    """A file whose connection breaks while it is being read."""

    def __init__(self, error: Exception) -> None:
        self._error = error

    def __iter__(self) -> Iterator[bytes]:
        yield b"hel"
        raise self._error


def _settings(supabase_url: str = "https://example.supabase.co") -> SimpleNamespace:
    return SimpleNamespace(
        supabase_url=supabase_url,
        supabase_service_key=SimpleNamespace(get_secret_value=lambda: "a.b.c"),
        policies_bucket="policies",
        archive_bucket="policies-archive",
        user_policies_bucket="user-policies",
    )


@pytest.fixture
def make_client(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr("time.sleep", lambda _seconds: None)

    def _make(*replies) -> tuple[SupabaseStorageClient, list[str]]:
        """The last reply repeats for any further request."""
        script = list(replies)
        requests: list[str] = []

        def _answer(request: httpx.Request) -> httpx.Response:
            requests.append(request.url.path)
            reply = script.pop(0) if len(script) > 1 else script[0]
            if isinstance(reply, Exception):
                raise reply
            return reply

        client = SupabaseStorageClient(_settings())
        client._client.storage._client = httpx.Client(
            transport=httpx.MockTransport(_answer)
        )
        return client, requests

    return _make


class TestWakingUp:
    def test_listing_waits_for_supabase_to_wake_up(self, make_client) -> None:
        client, _ = make_client(WAKING_UP_500, WAKING_UP_544, FILE_LIST)
        assert [f["name"] for f in client.list_files("policies")] == ["privacy.md"]

    def test_download_waits_for_supabase_to_wake_up(self, make_client) -> None:
        client, _ = make_client(WAKING_UP_500, WAKING_UP_544, CONTENT)
        assert client.download("policies", "a.md") == b"hello"

    def test_saving_waits_for_supabase_to_wake_up(self, make_client) -> None:
        """A lost save would lose the old version of a policy for good."""
        saved = httpx.Response(200, json={"Key": "policies/a.md", "Id": "1"})
        client, requests = make_client(WAKING_UP_500, WAKING_UP_544, saved)
        client.upload("policies", "a.md", b"hello")
        assert len(requests) == 3

    @pytest.mark.parametrize(
        "hiccup",
        [
            pytest.param(httpx.ConnectError("no route"), id="no connection"),
            pytest.param(httpx.RemoteProtocolError("closed"), id="connection cut"),
            pytest.param(_error(429, "Busy", "Too many requests"), id="busy"),
            pytest.param(
                httpx.Response(522, html="<h1>timed out</h1>"), id="html error page"
            ),
            pytest.param(
                httpx.Response(503, json={"message": "upstream timeout"}),
                id="gateway error without a code",
            ),
        ],
    )
    def test_other_passing_failures_are_retried(self, make_client, hiccup) -> None:
        client, _ = make_client(hiccup, CONTENT)
        assert client.download("policies", "a.md") == b"hello"


class TestBrokenConnection:
    @pytest.mark.parametrize(
        "error",
        [
            pytest.param(
                ProtocolError(
                    "Invalid input ConnectionInputs.RECV_DATA "
                    "in state ConnectionState.CLOSED"
                ),
                id="raw HTTP/2 error",
            ),
            pytest.param(
                RuntimeError("deque mutated during iteration"),
                id="threads got in each other's way",
            ),
        ],
    )
    def test_file_that_breaks_off_halfway_is_downloaded_again(
        self, make_client, error
    ) -> None:
        """httpx passes these errors on as they are, not as its own type."""
        broken = httpx.Response(200, stream=_BreaksHalfway(error))
        client, requests = make_client(broken, CONTENT)
        assert client.download("policies", "a.md") == b"hello"
        assert len(requests) == 2

    def test_parallel_downloads_do_not_share_a_connection(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Threads sharing one HTTP/2 connection break it, so only offer HTTP/1.1."""
        monkeypatch.setattr("time.sleep", lambda _seconds: None)
        greetings: list[bytes] = []

        def _read_greeting_and_hang_up() -> None:
            connection, _ = server.accept()
            with connection:
                greetings.append(connection.recv(65536))

        with socket.create_server(("127.0.0.1", 0)) as server:
            port = server.getsockname()[1]
            listener = threading.Thread(
                target=_read_greeting_and_hang_up, daemon=True
            )
            listener.start()
            client = SupabaseStorageClient(_settings(f"https://127.0.0.1:{port}"))
            monkeypatch.setattr("plaindr.clients.storage._MAX_ATTEMPTS", 1)
            with pytest.raises(httpx.TransportError):
                client.download("policies", "a.md")
            listener.join(timeout=5)

        # The TLS greeting lists the protocols on offer: 9 bytes, one entry.
        assert b"\x00\x09\x08http/1.1" in greetings[0]

    def test_skipped_policy_is_logged_with_the_reason(
        self, make_client, caplog: pytest.LogCaptureFixture
    ) -> None:
        client, _ = make_client(FILE_LIST, httpx.ReadError("connection lost"))
        with caplog.at_level(logging.WARNING):
            assert client.download_all_policies() == {}
        skipped = [m for m in caplog.messages if "skipping" in m]
        assert len(skipped) == 1
        assert "privacy.md" in skipped[0]
        assert "ReadError: connection lost" in skipped[0]


class TestRealFailures:
    def test_listing_that_keeps_failing_raises_instead_of_looking_empty(
        self, make_client
    ) -> None:
        client, requests = make_client(WAKING_UP_544)
        with pytest.raises(StorageApiError):
            client.list_files("policies")
        assert len(requests) > 1

    @pytest.mark.parametrize(
        "refusal",
        [
            pytest.param(NOT_FOUND, id="missing file"),
            pytest.param(_error(400, "InvalidKey", "Invalid key"), id="bad request"),
            pytest.param(_error(403, "Unauthorized", "No access"), id="no access"),
        ],
    )
    def test_clear_refusal_is_not_retried(self, make_client, refusal) -> None:
        client, requests = make_client(refusal)
        with pytest.raises(StorageApiError):
            client.download("policies", "nope.md")
        assert len(requests) == 1
