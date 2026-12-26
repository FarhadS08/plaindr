"""Shared FastAPI dependencies — singleton clients per app lifecycle."""

import threading
import time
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

# A failed load takes half a minute or more, so requests don't repeat it at once.
_FAILED_LOAD_PAUSE = 15  # seconds
_last_failure: float | None = None

# Set by the first successful load and never cleared: a reload keeps the old
# policies until the new ones are complete.
policy_store_loaded = threading.Event()


@lru_cache
def _load_policy_store() -> PolicyStore:
    global _last_failure
    try:
        store = PolicyStore(get_storage_client(), get_settings())
        store.load()
    except Exception:
        _last_failure = time.monotonic()
        raise
    _last_failure = None
    policy_store_loaded.set()
    return store


def warm_policy_store() -> None:
    """Load the shared store, even shortly after a failed load."""
    with _policy_store_lock:
        _load_policy_store()


def get_policy_store() -> PolicyStore:
    """Return the shared store. The first caller loads it, the others wait.

    Shortly after a failed load, callers get a 503 instead.
    """
    with _policy_store_lock:
        # Checked with the lock held, for those who waited for the failed load.
        if (
            _last_failure is not None
            and time.monotonic() - _last_failure < _FAILED_LOAD_PAUSE
        ):
            raise HTTPException(
                status_code=503,
                detail="The policies are not available yet. Please try again.",
                headers={"Retry-After": str(_FAILED_LOAD_PAUSE)},
            )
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
