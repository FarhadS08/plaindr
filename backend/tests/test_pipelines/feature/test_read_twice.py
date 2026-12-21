"""A change is only saved if the page shows it twice.

Some sites pick the version by the reader's country, and that changes from one
reading to the next. On 17 December 2026 the UK version of Claude's terms was
reported as a high-risk change of the US one.
"""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from uuid import uuid4

import pytest

import plaindr.pipelines.feature.orchestrator as orch
import plaindr.pipelines.feature.second_reading as second_reading
from plaindr.models.policy import PolicyDocument
from plaindr.pipelines.feature.run_result import PipelineResult
from plaindr.pipelines.feature.scraper import ScrapeResult

CLAUSES = [
    f"Clause {n}. These terms of service say how we handle personal data of kind {n}, "
    "and when we may share that information with third parties."
    for n in range(1, 21)
]


def _page(*extra: str, clauses: list[str] = CLAUSES) -> str:
    return "\n\n".join(["# Terms of Service", *clauses, *extra])


SAVED = _page()
UK_VERSION = _page(
    "If you live in the United Kingdom, your contract is with Acme Ireland Limited.",
    clauses=CLAUSES[:-4],
)
UPDATED = _page("We now also train our models on the content that you upload.")
HALF_LOADED = _page(clauses=CLAUSES[:12])
AD = "Join our conference in {} and meet the team behind the product."


def _recheck(first: str, second: str | Exception, saved: str = SAVED):
    """Check one policy again; returns the text that is kept, and the mock reader."""
    policy = PolicyDocument(
        id="0" * 32, author_id=uuid4(), title="Acme", policy_type="terms",
        source_url="https://acme.com/legal/terms", content=saved,
    )
    read = MagicMock(side_effect=[
        ScrapeResult(task=MagicMock(), raw_markdown=text, success=bool(text))
        for text in (first, second)
    ])
    with (
        patch.object(orch, "scrape_task", read),
        patch.object(second_reading, "scrape_task", read),
        patch.object(orch, "save_policy") as save,
    ):
        orch._rescrape_policy(
            policy, MagicMock(), MagicMock(), SimpleNamespace(), MagicMock(),
            MagicMock(), PipelineResult(),
        )
    return save.call_args.args[0].content, read


@pytest.mark.parametrize(
    ("first", "second", "kept"),
    [
        (UK_VERSION, SAVED, SAVED),
        (HALF_LOADED, SAVED, SAVED),
        (UPDATED, HALF_LOADED, SAVED),
        (UPDATED, UPDATED, UPDATED),
        (UPDATED, "", UPDATED),
        (UPDATED, "# 404\n\nPage not found", UPDATED),
    ],
    ids=[
        "other-country", "half-loaded", "no-change-seen-twice", "confirmed",
        "second-reading-failed", "second-reading-is-an-error-page",
    ],
)
def test_what_is_kept(first: str, second: str, kept: str) -> None:
    assert _recheck(first, second)[0] == kept


def test_a_changing_advert_does_not_let_the_other_country_through() -> None:
    saved = f"{SAVED}\n\n{AD.format('Berlin')}"
    uk = f"{UK_VERSION}\n\n{AD.format('London')}"
    us = f"{SAVED}\n\n{AD.format('Tokyo')}"
    assert _recheck(uk, us, saved)[0] == us


def test_different_text_in_each_reading_is_no_change() -> None:
    first, second = (f"{SAVED}\n\n{AD.format(city)}" for city in ("London", "Tokyo"))
    assert _recheck(first, second)[0] == SAVED


def test_a_changing_advert_does_not_hide_a_real_change() -> None:
    saved = f"{SAVED}\n\n{AD.format('Berlin')}"
    first, second = (f"{UPDATED}\n\n{AD.format(c)}" for c in ("London", "Tokyo"))
    assert "train our models" in _recheck(first, second, saved)[0]


def test_an_unchanged_page_is_read_once() -> None:
    _, read = _recheck(SAVED.replace("Clause 3.", "**Clause 3**"), "unused")
    assert read.call_count == 1


def test_the_second_reading_does_not_start_the_expensive_agent() -> None:
    _, read = _recheck(UPDATED, UPDATED)
    assert read.call_args_list[0].kwargs["agent"] is not None
    assert read.call_args_list[1].kwargs.get("agent") is None
