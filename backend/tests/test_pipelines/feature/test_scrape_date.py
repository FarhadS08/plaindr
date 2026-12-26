"""The site shows `scraped_at` as "Updated", so it follows real changes only."""

from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from uuid import uuid4

import plaindr.pipelines.feature.orchestrator as orch
import plaindr.pipelines.feature.policy_writer as writer
import plaindr.pipelines.feature.second_reading as second_reading
from plaindr.clients.policy_store import PolicyStore
from plaindr.models.diff import PolicyChangeAnalysis
from plaindr.models.policy import PolicyDocument
from plaindr.pipelines.feature.run_result import PipelineResult
from plaindr.pipelines.feature.scraper import ScrapeResult

FIRST_SCRAPED = datetime(2026, 1, 1)  # saved files have no time zone
SETTINGS = SimpleNamespace(policies_bucket="policies", archive_bucket="archive")
OLD = "# Terms of Service\n\n" + "\n\n".join(
    f"## {n}. Your data\n\nUnder these terms of service, rule {n} applies to your "
    "personal data, and we may share information with third parties."
    for n in range(1, 15)
)
NEW = f"{OLD}\n\nWe now also train models on your content."


def _weekly_check(policy_changed: bool) -> PolicyDocument:
    """Check a policy whose text differs, and load the file that was written."""
    policy = PolicyDocument(
        id="0" * 32, author_id=uuid4(), title="Acme", policy_type="terms",
        source_url="https://acme.com/terms", content=OLD, scraped_at=FIRST_SCRAPED,
    )
    storage, store = MagicMock(), MagicMock()
    store.get_policy_by_source_url.return_value = policy
    store.get_company_name.return_value = "Acme"
    analysis = PolicyChangeAnalysis(
        summary="s", key_changes=[], consequences="c", risk_level="low",
        policy_changed=policy_changed,
    )

    def read(_scraper: object, task: object, agent: object = None) -> ScrapeResult:
        return ScrapeResult(task=task, raw_markdown=NEW, success=True)

    with (
        patch.object(orch, "scrape_task", read),
        patch.object(second_reading, "scrape_task", read),
        patch.object(writer, "analyze_policy_change", return_value=analysis),
    ):
        orch._rescrape_policy(
            policy, MagicMock(), None, SETTINGS, storage, store, PipelineResult()
        )

    folder, name, text = storage.upload_policy.call_args.args
    bucket = MagicMock()
    bucket.download_text.return_value = "[]"
    bucket.download_all_policies.return_value = {f"{folder}/{name}": text}
    bucket.list_files.return_value = []
    loaded = PolicyStore(bucket, SETTINGS)
    loaded.load()
    return loaded.list_policies()[0]


def test_a_new_version_gets_a_new_date() -> None:
    saved = _weekly_check(policy_changed=True)
    assert saved.version == 2
    assert saved.scraped_at.date() == datetime.now(UTC).date()


def test_a_cosmetic_change_keeps_the_date() -> None:
    saved = _weekly_check(policy_changed=False)
    assert saved.version == 1
    assert saved.scraped_at == FIRST_SCRAPED
