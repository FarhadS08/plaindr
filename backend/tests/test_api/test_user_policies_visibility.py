"""Who may see a submitted policy: its owner and members of its organization."""

from typing import Any

import pytest

from plaindr.api.routers.user_policies import _row_visible_to_caller


class _Memberships:
    """Knows one membership: "member" belongs to "org-1"."""

    def is_org_member(self, user_id: str, organization_id: str) -> bool:
        return (user_id, organization_id) == ("member", "org-1")


@pytest.mark.parametrize(
    ("row", "caller", "visible"),
    [
        ({"user_id": "owner", "organization_id": None}, "owner", True),
        ({"user_id": "owner", "organization_id": "org-1"}, "owner", True),
        ({"user_id": "owner", "organization_id": "org-1"}, "member", True),
        ({"user_id": "owner", "organization_id": "org-1"}, "stranger", False),
        ({"user_id": "owner", "organization_id": "org-2"}, "member", False),
        ({"user_id": "owner", "organization_id": None}, "member", False),
        ({"user_id": "owner", "organization_id": ""}, "member", False),
        ({}, "member", False),
    ],
)
def test_row_visibility(row: dict[str, Any], caller: str, visible: bool) -> None:
    assert _row_visible_to_caller(row, caller, _Memberships()) is visible
