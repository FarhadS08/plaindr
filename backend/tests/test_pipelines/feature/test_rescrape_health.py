"""The weekly job must fail loudly when it did not do its work.

Between June and December 2026 it reported success while checking nothing
(Supabase asleep) or saving changes whose AI analysis had failed (retired
model, rejected key). Nobody could see it from Railway's green ticks.
"""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from uuid import uuid4

import pytest
from firecrawl.v2.utils.error_handler import PaymentRequiredError
from storage3.exceptions import StorageApiError

import plaindr.cli as cli
import plaindr.pipelines.feature.orchestrator as orch
import plaindr.pipelines.feature.policy_writer as writer
from plaindr.clients.firecrawl import FirecrawlClient
from plaindr.clients.policy_store import PolicyStore
from plaindr.clients.protocol import HybridScraper
from plaindr.models.policy import PolicyDocument
from plaindr.pipelines.feature.orchestrator import run_rescrape
from plaindr.pipelines.feature.run_result import PipelineResult

SETTINGS = SimpleNamespace(
    policies_bucket="policies",
    archive_bucket="policies-archive",
    scraper_backend="firecrawl",
)


def _storage(companies: object, policies: dict[str, str]) -> MagicMock:
    storage = MagicMock()
    storage.download_text.side_effect = (
        companies if isinstance(companies, Exception) else lambda _b, _p: companies
    )
    storage.download_all_policies.return_value = policies
    storage.list_files.return_value = []
    return storage


class TestNothingToCheck:
    def test_job_refuses_to_run_on_an_empty_policy_list(self) -> None:
        storage = _storage("[]", {})
        with (
            patch.object(orch, "SupabaseStorageClient", lambda _s: storage),
            pytest.raises(RuntimeError, match="0 companies, 0 policies"),
        ):
            run_rescrape(SETTINGS)


class TestCompanyListUnavailable:
    def test_unreachable_storage_is_an_error(self) -> None:
        """With no company names, changed policies would be filed in wrong folders."""
        down = StorageApiError("Connection timed out", "DatabaseTimeout", "544")
        with pytest.raises(StorageApiError):
            PolicyStore(_storage(down, {}), SETTINGS).load()

    def test_first_run_without_a_company_list_still_works(self) -> None:
        missing = StorageApiError("Object not found", "not_found", "404")
        store = PolicyStore(_storage(missing, {}), SETTINGS)
        store.load()
        assert store.count_companies() == 0


class TestFailureReason:
    @pytest.mark.parametrize(
        "result",
        [
            PipelineResult(tasks_total=10, scrape_success=8, scrape_failed=2),
            PipelineResult(
                tasks_total=10, scrape_success=10, diffs_computed=3, analyses_failed=1
            ),
        ],
    )
    def test_a_few_failures_are_normal(self, result: PipelineResult) -> None:
        assert result.failure_reason() is None

    def test_no_page_could_be_read(self) -> None:
        result = PipelineResult(tasks_total=10, scrape_failed=10)
        assert "none of the 10 pages" in (result.failure_reason() or "")

    def test_no_change_could_be_analysed(self) -> None:
        result = PipelineResult(
            tasks_total=10, scrape_success=10, diffs_computed=3, analyses_failed=3
        )
        assert "all 3" in (result.failure_reason() or "")

    def test_failed_analysis_is_counted(
        self, policy_document: PolicyDocument
    ) -> None:
        store, result = MagicMock(), PipelineResult()
        store.get_policy_by_source_url.return_value = policy_document
        store.get_company_name.return_value = "Acme"
        changed = policy_document.model_copy(
            update={"id": "1" * 32, "content": "We now sell your personal data."}
        )
        rejected = RuntimeError("401")
        with patch.object(writer, "analyze_policy_change", side_effect=rejected):
            writer.save_policy(changed, SETTINGS, MagicMock(), store, result)
        assert (result.analyses_failed, result.policies_changed) == (1, 1)


class TestExitCode:
    def _run(self, result: PipelineResult) -> None:
        with (
            patch("plaindr.config.Settings", lambda: SETTINGS),
            patch.object(orch, "run_rescrape", lambda _s: result),
        ):
            cli._cmd_rescrape()

    def test_useless_run_exits_with_an_error(self) -> None:
        with pytest.raises(SystemExit) as exc:
            self._run(PipelineResult(tasks_total=10, scrape_failed=10))
        assert exc.value.code == 1

    def test_good_run_exits_normally(self) -> None:
        self._run(PipelineResult(tasks_total=10, scrape_success=10))


NO_CREDITS = PaymentRequiredError("Payment Required: Insufficient credits", 402)


def _firecrawl(error: Exception) -> FirecrawlClient:
    with patch("plaindr.clients.firecrawl.FirecrawlApp"):
        client = FirecrawlClient(MagicMock())
    client._app.scrape.side_effect = error
    client._app.agent.side_effect = error
    return client


def _policy(number: int) -> MagicMock:
    return MagicMock(
        author_id=uuid4(), title="Acme", policy_type="privacy_policy",
        source_url=f"https://acme.test/{number}/privacy", content="Saved text",
    )


class TestOutOfCredits:
    """On 2026-12-20 the job sent 460 more requests after the credits ran out."""

    def _run(self, scraper: object, pages: int = 5) -> PipelineResult:
        store = MagicMock()
        store.list_policies.return_value = [_policy(n) for n in range(pages)]
        with (
            patch.object(orch, "SupabaseStorageClient", MagicMock()),
            patch.object(orch, "PolicyStore", lambda *_: store),
            patch.object(orch, "create_clients", lambda *_: (scraper,) * 3),
            patch.object(orch, "write_completeness_report", MagicMock()),
            patch.object(orch, "rescrape_user_policies") as self.user_policies,
        ):
            return run_rescrape(SETTINGS)

    def test_the_run_stops_at_the_first_refusal(self) -> None:
        client = _firecrawl(NO_CREDITS)
        result = self._run(client)
        assert client._app.scrape.call_count == 1
        assert result.out_of_credits
        assert result.scrape_failed == 1
        reason = result.failure_reason() or ""
        assert "no credits left" in reason
        assert "only 0 of 5 pages were checked" in reason

    def test_policies_of_users_are_not_marked_as_failed(self) -> None:
        self._run(_firecrawl(NO_CREDITS))
        self.user_policies.assert_not_called()

    def test_other_errors_do_not_stop_the_run(self) -> None:
        client = _firecrawl(RuntimeError("Request timed out"))
        result = self._run(client)
        assert result.scrape_failed == 5
        assert not result.out_of_credits
        self.user_policies.assert_called_once()

    def test_the_free_browser_carries_on_without_credits(self) -> None:
        """In hybrid mode Firecrawl only helps with pages the browser can't read."""
        browser = MagicMock()
        browser.scrape_with_pagination.return_value = ""
        browser.scrape.return_value = ""
        result = self._run(
            HybridScraper(primary=browser, fallback=_firecrawl(NO_CREDITS))
        )
        assert browser.scrape_with_pagination.call_count == 5
        assert not result.out_of_credits


class TestMostPagesUnread:
    def test_more_than_half_failing_is_a_failed_run(self) -> None:
        result = PipelineResult(tasks_total=463, scrape_success=3, scrape_failed=460)
        assert "460 of 463 pages could not be read" in (result.failure_reason() or "")

    def test_rejected_pages_count_as_unread(self) -> None:
        """A bot check or login page on every site used to end in a green run."""
        result = PipelineResult(
            tasks_total=463, scrape_success=463, content_rejected=463
        )
        assert "463 of 463 pages gave no usable text" in (result.failure_reason() or "")

    def test_the_problems_are_added_up(self) -> None:
        result = PipelineResult(
            tasks_total=100, scrape_success=80,
            scrape_failed=20, content_rejected=20, wrong_page=11,
        )
        assert "51 of 100 pages" in (result.failure_reason() or "")
        result.wrong_page = 10
        assert result.failure_reason() is None


class TestSummary:
    def test_it_counts_problems_instead_of_listing_them(self) -> None:
        result = PipelineResult(
            tasks_total=463, scrape_success=3, scrape_failed=460, policies_unchanged=3,
            errors=[f"Scrape failed https://acme.test/{n}" for n in range(460)],
        )
        summary = result.summary()
        assert "scrape_failed=460" in summary
        assert "https://" not in summary
        assert len(summary) < 500
