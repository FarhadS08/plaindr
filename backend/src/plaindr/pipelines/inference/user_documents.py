"""The policies that users and their organizations added themselves.

These come from strangers and belong to one owner, so this module decides
who may see which document and marks every text as untrusted input.
"""

import logging
import re
from functools import lru_cache

from plaindr.clients.storage import SupabaseStorageClient
from plaindr.config import Settings
from plaindr.pipelines.inference.documents import RetrievalDoc, SourceKind
from plaindr.utils.storage_path import is_owned_storage_path

logger = logging.getLogger(__name__)

# Per-document content cap for user-submitted policies. Keeps a single
# malicious or oversized upload from dominating the context window and
# burning token budget.
_USER_POLICY_MAX_BYTES = 30 * 1024  # 30 KB hard cap

# Columns that actually exist on `user_policies` (migration 011). PostgREST
# rejects the whole request if any selected column is unknown, so keep this
# list to real columns only.
_USER_POLICY_COLUMNS = (
    "id, user_id, organization_id, url, title, content_hash, "
    "storage_path, is_canonical_mirror"
)


def fetch_user_documents(
    settings: Settings, user_id: str | None, organization_id: str | None
) -> list[RetrievalDoc]:
    """Load the documents that belong to the caller or their active org.

    Never raises: without them, answers still work from the curated corpus.
    """
    try:
        rows = _fetch_rows(settings, user_id, organization_id)
        return _rows_to_docs(settings, rows, user_id, organization_id)
    except Exception:
        logger.exception("Couldn't load user documents, answering without them")
        return []


@lru_cache(maxsize=4)
def _service_supabase(url: str, service_key: str):
    """Cached service-role Supabase client.

    Keyed on (url, service_key) so we don't re-open TLS on every query.
    Using lru_cache here is safe because `Settings` is effectively a
    singleton in this process.
    """
    # Imported lazily so a missing `supabase` package only fails when
    # user policies are actually requested, not on module import.
    from supabase import create_client

    return create_client(url, service_key)


# Scope ids are plain identifier tokens (Supabase UUIDs or Clerk-style
# ids like ``user_2ab...``). Anything with a PostgREST metacharacter (``,``
# ``.`` etc.) is rejected so it can't break out of the `or=` filter grammar.
_SAFE_SCOPE_ID_RE = re.compile(r"^[A-Za-z0-9_-]+$")


def _safe_scope_id(value: str | None) -> str | None:
    """Return ``value`` if it's a safe scope id token, else None."""
    if value is None:
        return None
    if _SAFE_SCOPE_ID_RE.match(value):
        return value
    logger.warning("Dropping unsafe scope id from user_policies filter")
    return None


def _fetch_rows(
    settings: Settings, user_id: str | None, organization_id: str | None
) -> list[dict]:
    """Fetch the `user_policies` rows of the caller and their active org."""
    # Defense in depth: these ids go into PostgREST's `or=` filter, where a
    # comma or a `.op.` sequence would add clauses (`x,storage_path.like.*`
    # returns every tenant's rows). Callers take them from a verified JWT and
    # a membership check, but nothing except a plain id gets through here.
    owners = {
        "user_id": _safe_scope_id(user_id),
        "organization_id": _safe_scope_id(organization_id),
    }
    clauses = [f"{column}.eq.{id_}" for column, id_ in owners.items() if id_]
    if not clauses:
        return []

    client = _service_supabase(
        settings.supabase_url,
        settings.supabase_service_key.get_secret_value(),
    )
    query = client.table("user_policies").select(_USER_POLICY_COLUMNS)
    return query.or_(",".join(clauses)).execute().data or []


def _truncate_user_content(content: str) -> str:
    """Cap a user-submitted doc at `_USER_POLICY_MAX_BYTES`.

    Truncates on a UTF-8 byte boundary and appends a visible sentinel
    so the LLM knows the source was cut.
    """
    encoded = content.encode("utf-8")
    if len(encoded) <= _USER_POLICY_MAX_BYTES:
        return content
    cut = encoded[:_USER_POLICY_MAX_BYTES]
    # Back off to a valid UTF-8 boundary (never split a multi-byte char).
    while cut and (cut[-1] & 0xC0) == 0x80:
        cut = cut[:-1]
    return cut.decode("utf-8", errors="ignore") + "\n\n... [truncated]"


def _wrap_user_submitted(content: str, owner: str, title: str) -> str:
    """Wrap user-supplied content with a provenance tag.

    Cheap prompt-injection mitigation: the model sees explicit
    untrusted-input framing around anything the user uploaded.
    """
    safe_owner = (owner or "unknown").replace('"', "'")
    safe_title = (title or "Untitled").replace('"', "'")
    return (
        f'<user_submitted owner="{safe_owner}" title="{safe_title}">\n'
        f"{content}\n"
        f"</user_submitted>"
    )


# Settings isn't hashable, so lru_cache can't key on it.
_STORAGE_CLIENT_CACHE: dict[tuple[str, str], SupabaseStorageClient] = {}


def _storage_client(settings: Settings) -> SupabaseStorageClient:
    """Reuse one storage client: a new TLS connection per query is slow."""
    key = (
        settings.supabase_url,
        settings.supabase_service_key.get_secret_value(),
    )
    client = _STORAGE_CLIENT_CACHE.get(key)
    if client is None:
        client = SupabaseStorageClient(settings)
        _STORAGE_CLIENT_CACHE[key] = client
    return client


def _download_markdown(settings: Settings, path: str) -> str | None:
    """Fetch one submission's text, or None if that fails."""
    try:
        return _storage_client(settings).download_user_policy(path)
    except Exception:
        logger.exception("Failed to download user policy path=%s", path)
        return None


def _submission_kind(
    row: dict, user_id: str | None, organization_id: str | None
) -> SourceKind:
    """Tell the caller's own submission from a teammate's."""
    in_org = bool(organization_id) and row.get("organization_id") == organization_id
    is_own = bool(user_id) and row.get("user_id") == user_id
    return "org_submission" if in_org and not is_own else "user_submission"


def _rows_to_docs(
    settings: Settings,
    rows: list[dict],
    user_id: str | None,
    organization_id: str | None,
) -> list[RetrievalDoc]:
    """Turn `user_policies` rows into documents for the prompt.

    Skips canonical mirrors, whose content is already in the curated corpus,
    rows whose text can't be fetched, and rows whose ``storage_path`` leaves
    the owner's ``<owner_id>/`` folder.
    """
    docs: list[RetrievalDoc] = []
    for row in rows:
        path = row.get("storage_path")
        if row.get("is_canonical_mirror") or not path:
            continue
        if not is_owned_storage_path(row, str(path)):
            logger.warning(
                "Skipping user_policies row id=%s: storage_path outside "
                "the owner's folder",
                row.get("id"),
            )
            continue

        markdown = _download_markdown(settings, path)
        if not markdown:
            continue

        title = row.get("title") or row.get("url") or "User submission"
        owner = str(row.get("user_id") or row.get("organization_id") or "")
        docs.append(
            RetrievalDoc(
                title=title,
                content=_wrap_user_submitted(
                    _truncate_user_content(markdown), owner, title
                ),
                source_url=str(row.get("url") or ""),
                source_kind=_submission_kind(row, user_id, organization_id),
                owner=owner,
            )
        )
    return docs
