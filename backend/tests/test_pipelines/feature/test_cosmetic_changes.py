"""Changes to the page around a policy are not reported as policy changes."""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from uuid import uuid4

import pytest

import plaindr.pipelines.feature.orchestrator as orch
from plaindr.models.diff import PolicyChangeAnalysis
from plaindr.models.policy import PolicyDocument
from plaindr.pipelines.feature.orchestrator import PipelineResult

OLD = "# Terms\n\nYou keep every right to the content that you upload."
NEW = f"{OLD}\n\nAsk our chat assistant anything about Acme."


def _save(analysis: PolicyChangeAnalysis | Exception):
    saved = PolicyDocument(
        id="0" * 32, author_id=uuid4(), title="Acme", policy_type="terms",
        source_url="https://acme.com/terms", content=OLD, version=3,
    )
    storage, store, result = MagicMock(), MagicMock(), PipelineResult()
    store.get_policy_by_source_url.return_value = saved
    store.get_company_name.return_value = "Acme"
    with patch.object(orch, "analyze_policy_change", side_effect=[analysis]):
        orch._upsert_and_sync(
            saved.model_copy(update={"id": "1" * 32, "content": NEW}),
            SimpleNamespace(policies_bucket="policies"), storage, store, result,
        )
    return storage, store, result


def _analysis(policy_changed: bool) -> PolicyChangeAnalysis:
    return PolicyChangeAnalysis(
        summary="s", key_changes=[], consequences="c", risk_level="low",
        policy_changed=policy_changed,
    )


def test_cosmetic_change_refreshes_the_copy_without_a_new_version() -> None:
    storage, store, result = _save(_analysis(policy_changed=False))
    store.register_policy.assert_called_once()
    copy = store.register_policy.call_args.args[0]
    assert (copy.content, copy.version) == (NEW, 3)
    assert (result.policies_unchanged, result.policies_changed) == (1, 0)
    assert result.diffs_computed == 0


def test_the_text_before_a_cosmetic_change_is_kept() -> None:
    """Claude may be wrong, or talked into it by the page: nothing may be lost."""
    storage, _, _ = _save(_analysis(policy_changed=False))
    storage.upload_archive.assert_called_once_with(
        "acme", "terms", f"v3-{'0' * 8}.md", OLD
    )


@pytest.mark.parametrize("analysis", [_analysis(True), RuntimeError("no answer")])
def test_real_or_unclear_change_is_reported(analysis) -> None:
    storage, store, result = _save(analysis)
    assert storage.upload_archive.called
    assert store.register_policy.call_args.args[0].version == 4
    assert (result.policies_changed, result.diffs_computed) == (1, 1)


def test_cosmetic_changes_count_as_analysed() -> None:
    """One failure next to many cosmetic changes is not a broken AI key."""
    result = PipelineResult(
        tasks_total=9, scrape_success=9,
        diffs_computed=1, analyses_failed=1, cosmetic_changes=5,
    )
    assert result.failure_reason() is None
