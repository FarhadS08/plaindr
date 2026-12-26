"""The public list of policy changes."""

from collections.abc import Generator
from unittest.mock import MagicMock
from uuid import UUID

import pytest
from fastapi.testclient import TestClient

from plaindr.api.app import create_app
from plaindr.api.dependencies import get_policy_store
from plaindr.clients.policy_store import PolicyStore
from plaindr.models.diff import DiffDocument


@pytest.fixture
def client() -> Generator[TestClient, None, None]:
    store = PolicyStore(MagicMock(), MagicMock())
    for i in range(120):
        diff = DiffDocument(
            id=f"diff-{i}",
            source_url=f"https://example.com/{i}",
            author_id=UUID(int=1),
            old_version_id="old",
            new_version_id="new",
            old_version=1,
            new_version=2,
            diff_text=f"+ clause {i}",
            stats={"lines_added": 1},
        )
        store._diffs.append(diff)
        store._diffs_by_id[diff.id] = diff
    app = create_app()
    app.dependency_overrides[get_policy_store] = lambda: store
    yield TestClient(app)


@pytest.mark.parametrize("limit", [-1, 0, 101])
def test_a_limit_out_of_range_is_refused(client: TestClient, limit: int) -> None:
    assert client.get(f"/api/diffs/recent?limit={limit}").status_code == 422


# What the website asks for, and the largest number allowed.
@pytest.mark.parametrize("limit", [3, 5, 10, 90, 100])
def test_the_newest_changes_are_listed(client: TestClient, limit: int) -> None:
    listed = client.get(f"/api/diffs/recent?limit={limit}").json()
    assert [d["id"] for d in listed] == [f"diff-{i}" for i in range(limit)]


def test_only_a_single_change_includes_its_text(client: TestClient) -> None:
    """The website shows the text on the page of one change, not in lists."""
    listed = client.get("/api/diffs/recent").json()
    assert {d["diff_text"] for d in listed} == {""}
    assert listed[0]["stats"] == {"lines_added": 1}
    # Also after a list request: the store shares its objects.
    assert client.get("/api/diffs/diff-0").json()["diff_text"] == "+ clause 0"
