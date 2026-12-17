"""Storage must survive Supabase waking up, and never pass off a failure as "no files".

On 2026-12-13 the weekly job's first two requests were answered with 500 and
544 while Supabase was waking up. 0.2 seconds later everything worked, but the
job had already concluded that there were no policies to check.

These tests run the real Supabase library against scripted server answers.
"""

from types import SimpleNamespace

import httpx
import pytest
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


@pytest.fixture
def make_client(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr("time.sleep", lambda _seconds: None)
    settings = SimpleNamespace(
        supabase_url="https://example.supabase.co",
        supabase_service_key=SimpleNamespace(get_secret_value=lambda: "a.b.c"),
        policies_bucket="policies",
        archive_bucket="policies-archive",
        user_policies_bucket="user-policies",
    )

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

        client = SupabaseStorageClient(settings)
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


class TestRealFailures:
    def test_listing_that_keeps_failing_raises_instead_of_looking_empty(
        self, make_client
    ) -> None:
        client, requests = make_client(WAKING_UP_544)
        with pytest.raises(StorageApiError):
            client.list_files("policies")
        assert len(requests) > 1

    def test_missing_file_is_not_retried(self, make_client) -> None:
        client, requests = make_client(NOT_FOUND)
        with pytest.raises(StorageApiError):
            client.download("policies", "nope.md")
        assert len(requests) == 1
