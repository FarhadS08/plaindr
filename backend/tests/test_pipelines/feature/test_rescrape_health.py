"""The weekly job must fail loudly when it did not do its work.

Between June and December 2026 it reported success while checking nothing
(Supabase asleep) or saving changes whose AI analysis had failed (retired
model, rejected key). Nobody could see it from Railway's green ticks.
"""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from storage3.exceptions import StorageApiError

import plaindr.cli as cli
import plaindr.pipelines.feature.orchestrator as orch
from plaindr.clients.policy_store import PolicyStore
from plaindr.pipelines.feature.orchestrator import PipelineResult, run_rescrape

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

    def test_failed_analysis_is_counted(self) -> None:
        result = PipelineResult()
        old = MagicMock(id="a", version=1)
        new = MagicMock(id="b", version=2)
        rejected = RuntimeError("401")
        with (
            patch.object(orch, "analyze_policy_change", side_effect=rejected),
            patch.object(orch, "DiffDocument", MagicMock()),
        ):
            orch._compute_and_store_diff(
                old, new, "acme", "privacy.md", SETTINGS, MagicMock(), MagicMock(),
                result=result, precomputed_hunks=[],
            )
        assert result.analyses_failed == 1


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
