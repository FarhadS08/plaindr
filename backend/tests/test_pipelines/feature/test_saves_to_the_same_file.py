"""A policy is written back to the file that it was loaded from."""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from uuid import uuid4

import plaindr.pipelines.feature.orchestrator as orch
from plaindr.models.policy import PolicyDocument
from plaindr.pipelines.feature.orchestrator import PipelineResult


def _update(storage_path: str | None) -> tuple[MagicMock, MagicMock]:
    saved = PolicyDocument(
        id="0" * 32, author_id=uuid4(), title="Acme", policy_type="tos",
        source_url="https://acme.com/legal/terms/en/", storage_path=storage_path,
        content="# Terms\n\nYou must be at least 16 years old to use Acme.",
    )
    storage, store = MagicMock(), MagicMock()
    store.get_policy_by_source_url.return_value = saved
    store.get_company_name.return_value = "Acme"
    changed = PolicyDocument(
        id="1" * 32, author_id=saved.author_id, title="Acme", policy_type="tos",
        source_url=saved.source_url,
        content="# Terms\n\nYou must be at least 18 years old to use Acme.",
    )
    with patch.object(orch, "analyze_policy_change", side_effect=RuntimeError):
        orch._upsert_and_sync(
            changed, SimpleNamespace(policies_bucket="policies"),
            storage, store, PipelineResult(),
        )
    return storage, store


def test_writes_back_to_the_file_it_came_from() -> None:
    """/legal/terms/en/ and /legal/privacy/en/ would both be called "en.md"."""
    storage, store = _update("acme-ai/tos-en.md")
    assert storage.upload_policy.call_args.args[:2] == ("acme-ai", "tos-en.md")
    for call in storage.upload_archive.call_args_list:
        assert call.args[:2] == ("acme-ai", "tos-en")
    assert store.register_policy.call_args.args[0].storage_path == "acme-ai/tos-en.md"


def test_names_the_file_after_the_page_when_it_is_unknown() -> None:
    storage, store = _update(None)
    assert storage.upload_policy.call_args.args[:2] == ("acme", "en.md")
    assert store.register_policy.call_args.args[0].storage_path == "acme/en.md"
