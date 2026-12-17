"""Ownership guard for user-policy storage paths.

Private user-policy objects live under ``<owner_id>/...`` in the
user-policies bucket, where ``owner_id`` is the row's
``organization_id`` (org-scoped) or ``user_id`` (personal). The path is
server-derived on write, but every read/delete re-verifies it as
defense-in-depth so a tampered row (or a future bug) can never pull
another tenant's object.

Shared by the user-policies router (read/delete endpoints) and the
retriever (which downloads submissions into the answer context).
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any


def is_owned_storage_path(row: Mapping[str, Any], storage_path: str) -> bool:
    """Return True if ``storage_path`` sits under the row owner's prefix.

    Rejects rows with no owner, any ``..`` segment, and prefix
    look-alikes (owner ``user-1`` must not match ``user-11/...``).
    """
    owner = str(row.get("organization_id") or row.get("user_id") or "")
    return bool(
        owner
        and ".." not in storage_path
        and storage_path.startswith(f"{owner}/")
    )
