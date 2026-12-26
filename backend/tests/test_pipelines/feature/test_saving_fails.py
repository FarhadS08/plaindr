"""When storage fails, the saved policy and its history stay as they were."""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from uuid import uuid4

import pytest

import plaindr.pipelines.feature.policy_writer as writer
from plaindr.models.diff import PolicyChangeAnalysis
from plaindr.models.policy import PolicyDocument
from plaindr.pipelines.feature.run_result import PipelineResult

OLD = "# Terms\n\nYou must be at least 16 years old to use Acme."
NEW = "# Terms\n\nYou must be at least 18 years old to use Acme."


def _save(storage: MagicMock, policy_changed: bool) -> PipelineResult:
    saved = PolicyDocument(
        id="0" * 32, author_id=uuid4(), title="Acme", policy_type="terms",
        source_url="https://acme.com/terms", content=OLD, version=3,
    )
    store, result = MagicMock(), PipelineResult()
    store.get_policy_by_source_url.return_value = saved
    store.get_company_name.return_value = "Acme"
    analysis = PolicyChangeAnalysis(
        summary="s", key_changes=[], consequences="c", risk_level="low",
        policy_changed=policy_changed,
    )
    with patch.object(writer, "analyze_policy_change", return_value=analysis):
        writer.save_policy(
            saved.model_copy(update={"id": "1" * 32, "content": NEW}),
            SimpleNamespace(policies_bucket="policies"), storage, store, result,
        )
    return result


@pytest.mark.parametrize("policy_changed", [True, False], ids=["change", "cosmetic"])
@pytest.mark.parametrize("broken", ["upload_archive", "upload_policy"])
def test_nothing_counts_as_done(broken: str, policy_changed: bool) -> None:
    storage = MagicMock()
    getattr(storage, broken).side_effect = RuntimeError("bucket is full")
    result = _save(storage, policy_changed)
    assert "https://acme.com/terms: bucket is full" in result.errors[0]
    assert (result.policies_changed, result.diffs_computed) == (0, 0)
    assert (result.policies_unchanged, result.cosmetic_changes) == (0, 0)


@pytest.mark.parametrize("policy_changed", [True, False], ids=["change", "cosmetic"])
def test_the_old_text_is_not_replaced_before_it_is_archived(
    policy_changed: bool,
) -> None:
    storage = MagicMock()
    storage.upload_archive.side_effect = RuntimeError("bucket is full")
    _save(storage, policy_changed)
    storage.upload_policy.assert_not_called()


def test_the_old_text_is_archived_before_the_report_about_it() -> None:
    """A report on the site must not point to a version that is missing."""
    storage = MagicMock()
    _save(storage, policy_changed=True)
    names = [call.args[2] for call in storage.upload_archive.call_args_list]
    assert names == ["v3.md", "v3-to-v4.json"]


@pytest.mark.parametrize("broken", ["upload_archive", "upload_policy"])
def test_the_run_counts_as_failed(broken: str) -> None:
    """Storage was asked several times by then, so this is not a passing hiccup."""
    storage = MagicMock()
    getattr(storage, broken).side_effect = RuntimeError("bucket is full")
    result = _save(storage, policy_changed=True)
    result.tasks_total = result.scrape_success = 10
    assert result.failure_reason() == "1 new or changed policies could not be saved"
    assert "saves_failed=1" in result.summary()


def test_a_run_that_saves_its_changes_is_fine() -> None:
    result = _save(MagicMock(), policy_changed=True)
    result.tasks_total = result.scrape_success = 10
    assert result.failure_reason() is None
