"""Only text that is a policy gets past the quality check, in both runs."""

from unittest.mock import MagicMock, patch
from uuid import uuid4

import pytest

import plaindr.pipelines.feature.orchestrator as orch
from plaindr.pipelines.feature.csv_loader import ScrapingTask
from plaindr.pipelines.feature.run_result import PipelineResult
from plaindr.pipelines.feature.scraper import ScrapeErrorType, ScrapeResult

URL = "https://acme.com/privacy"
TASK = ScrapingTask(
    company_id=uuid4(), company_name="Acme", category="", policy_url=URL,
    policy_type="privacy_policy",
)
POLICY = "# Privacy Policy\n\nLast updated: March 3, 2026\n\n" + "\n\n".join(
    f"We collect personal data of kind {n} and share this information with third "
    "parties only as this privacy policy describes."
    for n in range(12)
)
NOT_FOUND = "# 404\n\nPage not found"


def _accept(first: str, second: str = "", **scraped: object):
    page = ScrapeResult(
        task=TASK, raw_markdown=first, **{"success": True, **scraped}
    )
    retry = ScrapeResult(task=TASK, raw_markdown=second, success=bool(second))
    result = PipelineResult()
    with patch.object(
        orch, "scrape_task_with_escalation", return_value=retry
    ) as escalate:
        accepted = orch._accept(page, MagicMock(), None, result)
    return accepted, result, escalate


def test_a_policy_is_accepted_with_its_date() -> None:
    page, result, escalate = _accept(POLICY)
    assert "personal data of kind 11" in page.text
    assert str(page.effective_date) == "2026-03-03"
    assert result.scrape_success == 1
    escalate.assert_not_called()


@pytest.mark.parametrize("unusable", [NOT_FOUND, "", "---"])
def test_anything_else_is_read_again_in_another_way(unusable: str) -> None:
    page, result, _ = _accept(unusable, POLICY)
    assert "personal data of kind 11" in page.text
    assert str(page.effective_date) == "2026-03-03"
    assert (result.smart_escalations, result.smart_escalation_recovered) == (1, 1)


def test_a_page_that_stays_unusable_is_rejected() -> None:
    page, result, _ = _accept(NOT_FOUND, NOT_FOUND)
    assert page is None
    assert (result.content_rejected, result.smart_escalation_recovered) == (1, 0)
    assert URL in result.errors[0]


def test_the_last_way_of_reading_is_not_followed_by_another() -> None:
    _, result, escalate = _accept(NOT_FOUND, tier_used=3)
    escalate.assert_not_called()
    assert result.content_rejected == 1


@pytest.mark.parametrize(
    ("error_type", "out_of_credits"),
    [(ScrapeErrorType.TIMEOUT, False), (ScrapeErrorType.OUT_OF_CREDITS, True)],
)
def test_an_unread_page_is_counted_once(
    error_type: ScrapeErrorType, out_of_credits: bool
) -> None:
    page, result, _ = _accept("", success=False, error="x", error_type=error_type)
    assert page is None
    assert (result.scrape_failed, result.scrape_success) == (1, 0)
    assert result.out_of_credits is out_of_credits
    assert result.completeness_entries[0].error_type == error_type.value
