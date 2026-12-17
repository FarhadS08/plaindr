"""A saved policy is only replaced wholesale by text we are sure about."""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from uuid import uuid4

import pytest

import plaindr.pipelines.feature.orchestrator as orch
from plaindr.models.policy import PolicyDocument
from plaindr.pipelines.feature.orchestrator import PipelineResult
from plaindr.pipelines.feature.scraper import ScrapeResult

URL = "https://acme.com/legal/terms"


def _policy_text(topic: str) -> str:
    return f"# {topic}\n\n" + "\n\n".join(
        f"## {n}. {topic}\n\nUnder these terms of service, {topic} rule {n} applies to "
        f"your personal data, and we may share {topic} information with third parties."
        for n in range(1, 15)
    )


SAVED = _policy_text("retention")
UPDATED = SAVED + "\n\nWe now also train models on your content."
REWRITTEN = _policy_text("licensing")
HOMEPAGE = _policy_text("marketing")


def _rescrape(clicked: str, plain: str, homepage: str = HOMEPAGE):
    """Re-check one policy. `clicked` is the first reading, `plain` the second."""
    policy = PolicyDocument(
        id="0" * 32, author_id=uuid4(), title="Acme", policy_type="terms",
        source_url=URL, content=SAVED,
    )
    pages = {URL: plain, "https://acme.com": homepage}
    scraper = MagicMock()
    scraper.scrape.side_effect = lambda url: pages[url.rstrip("/")]
    result = PipelineResult()
    with (
        patch.object(
            orch, "scrape_task",
            lambda _s, task, agent=None: ScrapeResult(
                task=task, raw_markdown=clicked, success=True
            ),
        ),
        patch.object(orch, "_upsert_and_sync") as save,
    ):
        orch._rescrape_policy(
            policy, scraper, None, SimpleNamespace(), MagicMock(), MagicMock(), result
        )
    saved = save.call_args.args[0].content if save.called else None
    return saved, result, scraper


def test_a_normal_update_is_saved_without_a_second_reading() -> None:
    saved, _, scraper = _rescrape(UPDATED, plain="unused")
    assert saved == UPDATED
    scraper.scrape.assert_not_called()


def test_the_second_reading_wins_when_it_is_the_known_policy() -> None:
    saved, result, _ = _rescrape(HOMEPAGE, plain=UPDATED)
    assert saved == UPDATED
    assert result.wrong_page == 0


def test_a_complete_rewrite_is_saved_when_both_readings_agree() -> None:
    saved, _, _ = _rescrape(REWRITTEN, plain=REWRITTEN)
    assert saved == REWRITTEN


@pytest.mark.parametrize(
    ("clicked", "plain"),
    [
        (REWRITTEN, HOMEPAGE),  # the two readings disagree
        (HOMEPAGE, HOMEPAGE),  # the address now leads to the homepage
        (REWRITTEN, ""),  # the second reading failed
        (HOMEPAGE, "# 404\n\n" + SAVED[:300]),  # ...or is only a scrap of it
    ],
    ids=["disagree", "homepage", "failed", "scrap"],
)
def test_otherwise_the_saved_policy_stays(clicked: str, plain: str) -> None:
    saved, result, _ = _rescrape(clicked, plain)
    assert saved is None
    assert result.wrong_page == 1
    assert URL in result.errors[0]


def test_a_failed_second_reading_does_not_stop_the_run() -> None:
    scraper = MagicMock()
    scraper.scrape.side_effect = TimeoutError("page took too long")
    assert orch._scrape_again(scraper, URL) == ""


def test_wrong_pages_everywhere_mark_the_run_as_failed() -> None:
    result = PipelineResult(tasks_total=10, scrape_success=10, wrong_page=6)
    assert "6 of 10" in (result.failure_reason() or "")
    assert PipelineResult(tasks_total=10, scrape_success=10, wrong_page=2).failure_reason() is None


@pytest.mark.parametrize(
    ("submitted", "mode"),
    [(HOMEPAGE, "canonical_unchanged"), (UPDATED, "canonical_updated")],
    ids=["homepage", "update"],
)
def test_a_user_submission_cannot_replace_a_policy_with_another_page(
    submitted: str, mode: str
) -> None:
    from plaindr.api.routers.user_policies import _run_canonical_update

    canonical = PolicyDocument(
        id="0" * 32, author_id=uuid4(), title="Acme", policy_type="terms",
        source_url=URL, content=SAVED,
    )
    reading = SimpleNamespace(markdown=submitted, content_hash="1" * 32)

    def count_change(*args: object) -> None:
        args[-1].policies_changed += 1

    with patch.object(orch, "_upsert_and_sync", side_effect=count_change) as save:
        got, _ = _run_canonical_update(
            canonical, reading, SimpleNamespace(), MagicMock(), MagicMock()
        )
    assert got == mode
    assert save.called is (mode == "canonical_updated")
