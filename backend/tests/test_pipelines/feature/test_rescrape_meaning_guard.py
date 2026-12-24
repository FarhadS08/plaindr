"""Regression tests for the user-policy rescrape meaning guard.

The reported bug: a rescrape that produced only whitespace/punctuation drift
was marked "updated" because detection compared raw MD5. The rescrape path
now compares the *meaning* signature before declaring a change, mirroring the
canonical path's semantic-equivalence guard.
"""

from unittest.mock import patch

import plaindr.pipelines.feature.second_reading as second_reading
import plaindr.pipelines.feature.user_policy_rescrape as user_rescrape
import plaindr.utils.url_guard as url_guard
from plaindr.pipelines.feature.run_result import PipelineResult
from plaindr.pipelines.feature.scraper import ScrapeErrorType, ScrapeResult
from plaindr.utils.hashing import md5_hash


class _FakeTable:
    def __init__(self, rows: list[dict]) -> None:
        self._rows = rows
        self.status: dict[str, str] = {}       # mark_user_policy_status
        self.updated: dict[str, tuple[str, str]] = {}  # id -> (hash, status)

    def list_rescrape_candidates(self) -> list[dict]:
        return self._rows

    def mark_user_policy_status(
        self, policy_id: str, status: str, *, error: str | None = None
    ) -> None:
        self.status[policy_id] = status

    def update_user_policy_after_scrape(
        self, policy_id: str, *, content_hash: str, storage_path: str, status: str
    ) -> None:
        self.updated[policy_id] = (content_hash, status)


class _FakeStorage:
    def __init__(self, files: dict[str, str]) -> None:
        self.files = dict(files)               # "owner/name" -> content

    def download_user_policy(self, path: str) -> str:
        return self.files[path]

    def upload_user_policy(self, owner: str, filename: str, content: str) -> None:
        self.files[f"{owner}/{filename}"] = content


def _check_all(
    table: _FakeTable,
    storage: _FakeStorage,
    scrape_task,
    address: str = "93.184.216.34",
) -> PipelineResult:
    result = PipelineResult()
    with (
        patch.object(url_guard, "_default_resolver", lambda host: [address]),
        patch.object(user_rescrape, "SupabaseTableClient", lambda settings: table),
        patch.object(user_rescrape, "scrape_task", scrape_task),
        patch.object(user_rescrape, "clean_markdown", lambda md: md),
        patch.object(second_reading, "scrape_task", scrape_task),
        patch.object(second_reading, "clean_markdown", lambda md: md),
    ):
        user_rescrape.rescrape_user_policies(
            settings=None, scraper=object(), agent=None, storage=storage, result=result
        )
    return result


def _run(
    rows: list[dict], files: dict[str, str], scrapes: dict[str, str]
) -> tuple[_FakeTable, _FakeStorage]:
    """Drive rescrape_user_policies with fakes. `scrapes` maps url -> new markdown."""
    table = _FakeTable(rows)
    storage = _FakeStorage(files)

    def fake_scrape_task(scraper, task, agent=None):
        return ScrapeResult(
            task=task, raw_markdown=scrapes[task.policy_url], success=True
        )

    _check_all(table, storage, fake_scrape_task)
    return table, storage


def _text(retention: str) -> str:
    return (
        "We collect your name and email address when you open an account. After "
        f"you close it we keep your personal data for {retention}"
    )


def _row(rid: str, url: str, old: str, path: str) -> dict:
    return {
        "id": rid,
        "url": url,
        "content_hash": md5_hash(old),
        "storage_path": path,
        "is_canonical_mirror": False,
    }


def test_cosmetic_drift_marked_unchanged():
    old = _text("30 days.")
    row = _row("row-cosmetic", "https://a.com/privacy", old, "owner-a/a.md")
    # Extra spaces + comma/period drift — different bytes, identical meaning.
    new_raw = _text(" 30  days,")
    table, _ = _run([row], {"owner-a/a.md": old}, {"https://a.com/privacy": new_raw})

    # Bytes differ so it enters the meaning-guard path, but the status must be
    # "unchanged" — no phantom "updated" surfaced to the user.
    assert table.updated["row-cosmetic"] == (md5_hash(new_raw), "unchanged")


def test_a_returned_currency_sign_is_saved_but_not_an_update():
    """Copies saved until December 2026 lost their currency signs."""
    old, new = _text("30 days for 10."), _text("30 days for €10.")
    row = _row("row-sign", "https://a.com/privacy", old, "owner-a/a.md")
    table, storage = _run([row], {"owner-a/a.md": old}, {"https://a.com/privacy": new})

    assert table.updated["row-sign"] == (md5_hash(new), "unchanged")
    assert storage.files["owner-a/a.md"] == new


def test_real_change_marked_updated():
    old = _text("30 days.")
    row = _row("row-real", "https://b.com/privacy", old, "owner-b/b.md")
    new_raw = _text("90 days.")  # real numeric change
    table, storage = _run(
        [row], {"owner-b/b.md": old}, {"https://b.com/privacy": new_raw}
    )

    assert table.updated["row-real"] == (md5_hash(new_raw), "updated")
    # Canonicalized bytes written back so next week's cheap md5 check matches.
    assert storage.files["owner-b/b.md"] == new_raw


def test_identical_bytes_take_fast_unchanged_path():
    old = _text("30 days.")
    row = _row("row-same", "https://c.com/privacy", old, "owner-c/c.md")
    table, _ = _run([row], {"owner-c/c.md": old}, {"https://c.com/privacy": old})

    # md5 matches → fast path → status stamp only, never the update path.
    assert table.status["row-same"] == "unchanged"
    assert "row-same" not in table.updated


def test_unreadable_old_copy_falls_back_to_changed():
    old = _text("30 days.")
    row = _row("row-blind", "https://d.com/privacy", old, "owner-d/d.md")
    new_raw = _text(" 30 days")  # cosmetic, but old copy is missing

    table = _FakeTable([row])

    class _BlindStorage(_FakeStorage):
        def download_user_policy(self, path: str) -> str:
            raise FileNotFoundError(path)

    storage = _BlindStorage({})

    def fake_scrape_task(scraper, task, agent=None):
        return ScrapeResult(task=task, raw_markdown=new_raw, success=True)

    _check_all(table, storage, fake_scrape_task)

    # Can't verify meaning → fail safe to "updated" rather than hide a change.
    assert table.updated["row-blind"] == (md5_hash(new_raw), "updated")


def test_one_unreadable_page_does_not_stop_the_others():
    text = _text("30 days.")
    rows = [_row(n, f"https://{n}.com/privacy", text, f"o/{n}.md") for n in ("a", "b")]
    table = _FakeTable(rows)

    def scrape(scraper, task, agent=None):
        if "a.com" in task.policy_url:
            return ScrapeResult(task=task, raw_markdown="", success=False, error="404")
        return ScrapeResult(task=task, raw_markdown=text, success=True)

    _check_all(table, _FakeStorage({}), scrape)
    assert table.status == {"a": "failed", "b": "unchanged"}


def test_without_credits_no_page_is_marked_as_failed():
    rows = [_row(n, f"https://{n}.com/privacy", "x", f"o/{n}.md") for n in ("a", "b")]
    table = _FakeTable(rows)

    def scrape(scraper, task, agent=None):
        return ScrapeResult(
            task=task, raw_markdown="", success=False, error="no credits",
            error_type=ScrapeErrorType.OUT_OF_CREDITS,
        )

    result = _check_all(table, _FakeStorage({}), scrape)
    assert result.out_of_credits
    assert table.status == {}


def test_an_address_that_has_become_internal_is_not_read():
    """It was public when the user added it, but its owner can change that."""
    table = _FakeTable([_row("a", "https://a.com/privacy.pdf", "x", "o/a.md")])
    read = []

    def scrape(scraper, task, agent=None):
        read.append(task.policy_url)
        return ScrapeResult(task=task, raw_markdown="secret", success=True)

    _check_all(table, _FakeStorage({}), scrape, address="169.254.169.254")
    assert read == []
    assert table.status == {"a": "failed"}
