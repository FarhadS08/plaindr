"""Retriever regressions: user_policies columns, storage-path guard,
and streaming error frame."""

from __future__ import annotations

import json
from typing import Any
from unittest.mock import MagicMock

import pytest
from pydantic import SecretStr

from plaindr.pipelines.inference import retriever as r

# Real columns on user_policies (migration 011).
_REAL_COLUMNS = {
    "id", "user_id", "organization_id", "url", "title", "content_hash",
    "storage_path", "is_canonical_mirror", "last_status", "last_scraped_at",
    "created_at", "updated_at",
}


def _settings() -> MagicMock:
    s = MagicMock()
    s.supabase_url = "https://example.supabase.co"
    s.supabase_service_key = SecretStr("svc")
    s.user_policies_bucket = "user-policies"
    return s


def test_fetch_selects_only_real_columns(monkeypatch: pytest.MonkeyPatch) -> None:
    selected: dict[str, Any] = {}

    class _Builder:
        def select(self, cols: str) -> _Builder:
            selected["cols"] = cols
            return self

        def or_(self, expr: str) -> _Builder:
            selected["or"] = expr
            return self

        def execute(self) -> Any:
            return MagicMock(data=[{"id": "1"}])

    client = MagicMock()
    client.table.return_value = _Builder()
    monkeypatch.setattr(r, "_service_supabase", lambda url, key: client)

    rows = r._fetch_user_policies_for_scope(_settings(), "user-1", "org-1")

    assert rows == [{"id": "1"}]
    cols = {c.strip() for c in selected["cols"].split(",")}
    assert cols <= _REAL_COLUMNS, cols - _REAL_COLUMNS
    assert selected["or"] == "user_id.eq.user-1,organization_id.eq.org-1"


def test_rows_to_docs_guards_storage_path(monkeypatch: pytest.MonkeyPatch) -> None:
    downloaded: list[str] = []

    def _dl(settings, bucket: str, path: str) -> str:
        downloaded.append(path)
        return "# Policy\nbody"

    monkeypatch.setattr(r, "_download_user_policy_markdown", _dl)
    rows = [
        {"id": "ok", "user_id": "user-1", "organization_id": None,
         "url": "https://a.com", "title": "A",
         "storage_path": "user-1/a.md", "is_canonical_mirror": False},
        {"id": "foreign", "user_id": "user-1", "organization_id": None,
         "url": "https://b.com", "title": "B",
         "storage_path": "victim/b.md", "is_canonical_mirror": False},
        {"id": "traversal", "user_id": "user-1", "organization_id": None,
         "url": "https://c.com", "title": "C",
         "storage_path": "user-1/../victim/c.md", "is_canonical_mirror": False},
        {"id": "mirror", "user_id": "user-1", "organization_id": None,
         "url": "https://d.com", "title": "D",
         "storage_path": "", "is_canonical_mirror": True},
    ]

    docs = r._user_policy_rows_to_docs(_settings(), rows, "user-1", None)

    assert downloaded == ["user-1/a.md"]
    assert [d.source_url for d in docs] == ["https://a.com"]


def _frames(chunks: list[str]) -> list[dict]:
    return [json.loads(c.removeprefix("data: ").strip()) for c in chunks]


def test_query_stream_emits_error_then_done_on_planning_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def _boom(*a: Any, **k: Any) -> None:
        raise RuntimeError("planner exploded: secret detail")

    monkeypatch.setattr(r, "_select_sources", _boom)

    frames = _frames(list(r.query_stream("q?", _settings(), MagicMock())))

    assert frames[-2]["type"] == "error"
    assert "secret detail" not in frames[-2]["message"]
    assert frames[-2]["message"]
    assert frames[-1] == {"type": "done"}


def test_query_stream_emits_error_then_done_mid_answer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    doc = r.RetrievalDoc(
        title="T", content="c", source_url="https://x.com",
        source_kind="canonical",
    )
    monkeypatch.setattr(r, "_select_sources", lambda *a, **k: [doc])
    monkeypatch.setattr(r, "_build_prompt", lambda *a, **k: "prompt")

    def _stream(prompt: str, settings: Any):
        yield "partial "
        raise RuntimeError("anthropic dropped")

    monkeypatch.setattr(r, "_stream_answer", _stream)

    frames = _frames(list(r.query_stream("q?", _settings(), MagicMock())))

    assert [f["type"] for f in frames] == ["sources", "token", "error", "done"]
