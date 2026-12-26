"""The AI agent of Firecrawl gets two minutes for a page, and one paid job."""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
import requests
from urllib3.exceptions import ReadTimeoutError

from plaindr.clients.firecrawl import FirecrawlClient
from plaindr.pipelines.feature.csv_loader import ScrapingTask
from plaindr.pipelines.feature.scraper import scrape_task_with_escalation

URL = "https://acme.com/terms"
POLICY = "# Terms\n\n" + "You must be at least 16 years old. " * 20


@pytest.fixture
def firecrawl():
    """The real Firecrawl library with a fake connection and a fake clock."""
    clock = SimpleNamespace(now=0.0, time=lambda: clock.now)
    clock.sleep = lambda seconds: setattr(clock, "now", clock.now + seconds)
    job = {"success": True, "id": "job-1", "status": "processing"}
    answer = SimpleNamespace(ok=True, status_code=200, json=lambda: job)
    settings = MagicMock()
    settings.firecrawl_api_key.get_secret_value.return_value = "test-only"
    with (
        patch("firecrawl.v2.methods.agent.time", clock),
        patch("requests.post", return_value=answer) as start,
        patch("requests.get", return_value=answer) as poll,
        patch("plaindr.pipelines.feature.scraper.time.sleep"),
    ):
        yield SimpleNamespace(
            client=FirecrawlClient(settings), clock=clock, job=job,
            start=start, poll=poll,
        )


def _escalate(firecrawl: SimpleNamespace):
    task = ScrapingTask(
        company_id="00000000-0000-0000-0000-000000000000", company_name="Acme",
        category="", policy_url=URL, policy_type="terms",
    )
    basic = MagicMock()
    basic.scrape.return_value = POLICY
    return scrape_task_with_escalation(basic, task, "too short", firecrawl.client)


def test_a_stuck_job_is_given_up_after_two_minutes(firecrawl) -> None:
    result = _escalate(firecrawl)
    assert firecrawl.clock.now < 130
    assert firecrawl.start.call_count == 1  # a second job would cost money again
    assert (result.success, result.tier_used) == (True, 3)


def test_no_request_waits_forever(firecrawl) -> None:
    _escalate(firecrawl)
    for call in (*firecrawl.start.call_args_list, *firecrawl.poll.call_args_list):
        assert call.kwargs["timeout"] is not None


@pytest.mark.parametrize(
    "timeout",
    [
        requests.ReadTimeout(),
        requests.ConnectTimeout(),
        # How requests reports an answer that stops halfway
        requests.ConnectionError(ReadTimeoutError(None, URL, "Read timed out.")),
        SimpleNamespace(ok=False, status_code=408, json=dict),
        SimpleNamespace(ok=False, status_code=504, json=dict),
    ],
    ids=["read", "connect", "body", "408", "504"],
)
def test_a_request_that_times_out_starts_no_second_job(firecrawl, timeout) -> None:
    firecrawl.poll.side_effect = [timeout] * 9
    result = _escalate(firecrawl)
    assert firecrawl.start.call_count == 1
    assert (result.success, result.tier_used) == (True, 3)


def test_a_start_that_times_out_is_not_repeated_by_us(firecrawl) -> None:
    """The library itself sends a request up to three times."""
    firecrawl.start.side_effect = requests.ReadTimeout()
    assert _escalate(firecrawl).tier_used == 3
    assert firecrawl.start.call_count == 3


def test_a_refused_connection_is_tried_again(firecrawl) -> None:
    firecrawl.start.side_effect = requests.ConnectionError("refused")
    assert _escalate(firecrawl).tier_used == 3
    assert firecrawl.start.call_count == 9


def test_a_finished_job_returns_the_policy(firecrawl) -> None:
    firecrawl.job.update(status="completed", data={"policy_text": POLICY})
    assert firecrawl.client.agent_extract_policy(URL) == POLICY


def test_a_failed_job_is_tried_again(firecrawl) -> None:
    firecrawl.job.update(status="failed")
    assert _escalate(firecrawl).tier_used == 3
    assert firecrawl.start.call_count == 3
