"""Shared FastAPI dependencies — singleton clients per app lifecycle."""

import threading
from functools import lru_cache

from fastapi import Depends, Header, HTTPException

from plaindr.clients.policy_store import PolicyStore
from plaindr.clients.storage import SupabaseStorageClient
from plaindr.clients.supabase_table import SupabaseTableClient
from plaindr.config import Settings


@lru_cache
def get_settings() -> Settings:
    return Settings()


@lru_cache
def get_storage_client() -> SupabaseStorageClient:
    return SupabaseStorageClient(get_settings())


# lru_cache alone lets simultaneous first calls each run the function.
_policy_store_lock = threading.Lock()


@lru_cache
def _load_policy_store() -> PolicyStore:
    store = PolicyStore(get_storage_client(), get_settings())
    store.load()
    return store


def get_policy_store() -> PolicyStore:
    """Return the shared store. The first caller loads it, the others wait."""
    with _policy_store_lock:
        return _load_policy_store()


def get_table_client(
    settings: Settings = Depends(get_settings),
) -> SupabaseTableClient:
    # Built per-request so Settings changes in tests propagate — the
    # underlying supabase-py client is cheap to construct.
    return SupabaseTableClient(settings)


def require_user(
    authorization: str | None = Header(default=None),
    table: SupabaseTableClient = Depends(get_table_client),
) -> str:
    """Resolve the caller's user_id from ``Authorization: Bearer ...``.

    Raises 401 when the header is missing or the token is rejected
    by Supabase. We return the user id as a plain string — that's
    what the JWT carries and what the ``user_policies.user_id``
    column stores (Clerk IDs are strings; Supabase auth ids are UUIDs
    but we keep the column as text so both shapes fit).
    """
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=401, detail="Missing Bearer token"
        )
    token = authorization.split(" ", 1)[1].strip()
    if not token:
        raise HTTPException(
            status_code=401, detail="Empty Bearer token"
        )
    user_id = table.verify_jwt(token)
    if not user_id:
        raise HTTPException(
            status_code=401, detail="Invalid or expired token"
        )
    return user_id
