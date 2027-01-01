"""A page request to Firecrawl has a time limit, and is paid for once."""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
import requests
from urllib3.exceptions import MaxRetryError, NewConnectionError, ProtocolError

from plaindr.clients.firecrawl import FirecrawlClient
from plaindr.clients.protocol import NoAnswerError
from plaindr.pipelines.feature.csv_loader import ScrapingTask
from plaindr.pipelines.feature.scraper import (
    ScrapeErrorType,
    scrape_task,
    scrape_task_with_escalation,
)

URL = "https://acme.com/terms"
TASK = ScrapingTask(
    company_id="00000000-0000-0000-0000-000000000000", company_name="Acme",
    category="", policy_url=URL, policy_type="terms",
)
PAGE = SimpleNamespace(
    ok=True, status_code=200,
    json=lambda: {"success": True, "data": {"markdown": "# Terms"}},
)
BAD_GATEWAY = SimpleNamespace(ok=False, status_code=502, json=dict)
REFUSED = requests.ConnectionError(
    MaxRetryError(None, URL, NewConnectionError(None, "refused"))
)
DROPPED = requests.ConnectionError(ProtocolError("closed without response"))
SILENT = requests.ReadTimeout("Read timed out.")


@pytest.fixture
def post():
    with patch("requests.post", return_value=PAGE) as post, patch("time.sleep"):
        yield post


@pytest.fixture
def client() -> FirecrawlClient:
    settings = MagicMock()
    settings.firecrawl_api_key.get_secret_value.return_value = "test-only"
    return FirecrawlClient(settings)


def test_every_request_has_a_time_limit(post, client) -> None:
    client.scrape(URL)
    client.scrape_with_actions(URL)
    client.map_policy_urls("https://acme.com")
    limits = [call.kwargs["timeout"] for call in post.call_args_list]
    # Firecrawl itself may work on a page for five minutes.
    assert len(limits) == 3
    assert all(limit and limit > 300 for limit in limits)


@pytest.mark.parametrize(
    "error",
    [SILENT, DROPPED, *([SimpleNamespace(ok=False, status_code=s, json=dict)]
                        for s in (504, 524))],
    ids=["silent", "dropped", "504", "524"],
)
def test_a_page_that_may_be_paid_for_is_not_requested_again(
    post, client, error
) -> None:
    post.side_effect = error
    with pytest.raises(NoAnswerError):
        client.scrape(URL)
    assert post.call_count == 1


def test_neither_by_the_cascade(post, client) -> None:
    post.side_effect = SILENT
    result = scrape_task(client, TASK)
    assert result.error_type is ScrapeErrorType.TIMEOUT
    assert post.call_count == 1
    assert not scrape_task_with_escalation(client, TASK, "too short").success
    assert post.call_count == 2


@pytest.mark.parametrize("error", [REFUSED, BAD_GATEWAY], ids=["refused", "502"])
def test_a_request_that_was_not_taken_is_sent_again(post, client, error) -> None:
    post.side_effect = [error, error, PAGE]
    assert client.scrape(URL) == "# Terms"
    post.side_effect = [error] * 9
    post.reset_mock()
    with pytest.raises(Exception, match="refused|502"):
        client.scrape(URL)
    assert post.call_count == 3
