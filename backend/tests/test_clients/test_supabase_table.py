"""Tests for SupabaseTableClient.upsert_user_policy.

Migration 011 only has *partial* unique indexes on (user_id, url) /
(organization_id, url), which PostgREST's ``on_conflict`` can't target.
The client must therefore select-then-update/insert instead of upserting.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

import pytest

from plaindr.clients.supabase_table import SupabaseTableClient


class _Result:
    def __init__(self, data: list[dict[str, Any]]) -> None:
        self.data = data


class _Query:
    """Records the chained calls of one PostgREST query."""

    def __init__(self, table: _FakeTable) -> None:
        self._table = table
        self.op: str | None = None
        self.payload: dict[str, Any] | None = None
        self.filters: list[tuple[str, Any]] = []

    def select(self, cols: str) -> _Query:
        self.op = "select"
        return self

    def insert(self, payload: dict[str, Any]) -> _Query:
        self.op, self.payload = "insert", payload
        return self

    def update(self, payload: dict[str, Any]) -> _Query:
        self.op, self.payload = "update", payload
        return self

    def upsert(self, *a: Any, **k: Any) -> _Query:  # pragma: no cover
        raise AssertionError("upsert(on_conflict=...) fails on partial indexes")

    def eq(self, col: str, val: Any) -> _Query:
        self.filters.append((col, val))
        return self

    def limit(self, n: int) -> _Query:
        return self

    def execute(self) -> _Result:
        self._table.queries.append(self)
        if self.op == "select":
            return _Result(self._table.existing)
        if self.op == "insert":
            return _Result([{"id": "new-id", **(self.payload or {})}])
        return _Result([{"id": dict(self.filters)["id"], **(self.payload or {})}])


class _FakeTable:
    def __init__(self, existing: list[dict[str, Any]]) -> None:
        self.existing = existing
        self.queries: list[_Query] = []


class _FakeClient:
    def __init__(self, table: _FakeTable) -> None:
        self._t = table

    def table(self, name: str) -> _Query:
        assert name == "user_policies"
        return _Query(self._t)


def _client(existing: list[dict[str, Any]]) -> tuple[SupabaseTableClient, _FakeTable]:
    t = _FakeTable(existing)
    c = SupabaseTableClient.__new__(SupabaseTableClient)
    c._client = _FakeClient(t)  # type: ignore[attr-defined]
    return c, t


_KW = dict(
    title="T",
    content_hash="h",
    storage_path="",
    is_canonical_mirror=True,
    last_status="promoted",
    last_scraped_at=datetime(2026, 1, 1, tzinfo=UTC),
)


def test_inserts_when_no_existing_row() -> None:
    c, t = _client(existing=[])
    row = c.upsert_user_policy(
        user_id="u1", organization_id=None, url="https://x.com/p", **_KW
    )
    assert row["id"] == "new-id"
    select, insert = t.queries
    assert select.filters == [("user_id", "u1"), ("url", "https://x.com/p")]
    assert insert.op == "insert"
    assert insert.payload["user_id"] == "u1"
    assert insert.payload["organization_id"] is None


def test_updates_existing_row_by_id_for_org_scope() -> None:
    c, t = _client(existing=[{"id": "row-7"}])
    row = c.upsert_user_policy(
        user_id=None, organization_id="org-1", url="https://x.com/p", **_KW
    )
    assert row["id"] == "row-7"
    select, update = t.queries
    assert select.filters == [("organization_id", "org-1"), ("url", "https://x.com/p")]
    assert update.op == "update"
    assert update.filters == [("id", "row-7")]
    assert update.payload["last_status"] == "promoted"


def test_requires_exactly_one_owner() -> None:
    c, _ = _client(existing=[])
    with pytest.raises(ValueError):
        c.upsert_user_policy(
            user_id="u", organization_id="o", url="https://x.com", **_KW
        )
