"""Copies saved without €, é and ≥ are replaced once, and reported never.

Until December 2026, cleaning deleted every non-ASCII character. Those copies
must get their signs back, or a later change from €10 to £10 stays unnoticed.
"""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from uuid import uuid4

import pytest

import plaindr.pipelines.feature.policy_writer as writer
from plaindr.models.diff import PolicyChangeAnalysis
from plaindr.models.policy import PolicyDocument
from plaindr.pipelines.feature.refiner import clean_markdown
from plaindr.pipelines.feature.run_result import PipelineResult
from plaindr.utils.hashing import md5_hash

PAGE = "# Terms\n\nAcme costs €10 a month. Our data officer is José García."
SAVED = "# Terms\n\nAcme costs 10 a month. Our data officer is Jos Garca."


def _policy(content: str, version: int = 3) -> PolicyDocument:
    return PolicyDocument(
        id=md5_hash(content), author_id=uuid4(), title="Acme", policy_type="terms",
        source_url="https://acme.com/terms", content=content, version=version,
    )


def _weekly_check(saved: PolicyDocument, page: str):
    """Check one page. Returns the copy that is saved now, and what was done."""
    cleaned = clean_markdown(page)
    storage, store, result = MagicMock(), MagicMock(), PipelineResult()
    store.get_policy_by_source_url.return_value = saved
    store.get_company_name.return_value = "Acme"
    analysis = PolicyChangeAnalysis(
        summary="s", key_changes=[], consequences="c", risk_level="low",
        policy_changed=True,
    )
    with patch.object(writer, "analyze_policy_change", return_value=analysis) as claude:
        writer.save_policy(
            saved.model_copy(update={"id": md5_hash(cleaned), "content": cleaned}),
            SimpleNamespace(policies_bucket="policies"), storage, store, result,
        )
    if store.register_policy.called:
        saved = store.register_policy.call_args.args[0]
        assert storage.upload_policy.call_args.args[2].endswith(saved.content)
    return saved, storage, claude, result


def test_the_signs_come_back_without_a_new_version() -> None:
    copy, storage, claude, result = _weekly_check(_policy(SAVED), PAGE)
    assert (copy.content, copy.version) == (PAGE, 3)
    assert (result.policies_unchanged, result.policies_changed) == (1, 0)
    assert result.cosmetic_changes == 0  # counts only what Claude has judged
    claude.assert_not_called()
    storage.upload_archive.assert_called_once_with(
        "acme", "terms", f"v3-{md5_hash(SAVED)[:8]}.md", SAVED
    )


def test_accents_alone_come_back_too() -> None:
    """Accents carry no meaning, so this looks like no difference at all."""
    page = "# Terms\n\nOur data officer is José, who answers every email."
    copy, *_ = _weekly_check(_policy(page.replace("́", "")), page)
    assert (copy.content, copy.version) == (page, 3)


def test_the_next_currency_change_is_reported() -> None:
    copy, *_ = _weekly_check(_policy(SAVED), PAGE)
    copy, _, _, result = _weekly_check(copy, PAGE.replace("€", "£"))
    assert (copy.content, copy.version) == (PAGE.replace("€", "£"), 4)
    assert result.policies_changed == 1


def test_at_least_comes_back_and_its_next_change_is_reported() -> None:
    page = "# Terms\n\nUsers must be ≥ 18 years old. Logs are kept for ≤ 30 days."
    old = "# Terms\n\nUsers must be 18 years old. Logs are kept for 30 days."
    copy, _, claude, _ = _weekly_check(_policy(old), page)
    assert (copy.content, copy.version) == (page, 3)
    claude.assert_not_called()

    copy, _, _, result = _weekly_check(copy, page.replace("≤", "≥"))
    assert (copy.version, result.policies_changed) == (4, 1)


@pytest.mark.parametrize("saved", [PAGE, SAVED.replace("10", "$10")])
def test_a_copy_that_misses_nothing_is_left_alone(saved: str) -> None:
    _, storage, _, result = _weekly_check(_policy(saved), f"{saved}\n\n---")
    storage.upload_policy.assert_not_called()
    storage.upload_archive.assert_not_called()
    assert result.policies_unchanged == 1
