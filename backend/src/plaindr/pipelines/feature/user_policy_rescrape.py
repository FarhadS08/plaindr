"""Check the pages that users added to their own library."""

import logging
from collections import Counter
from uuid import UUID

from plaindr.clients.protocol import AgentProtocol, OutOfCreditsError, ScraperProtocol
from plaindr.clients.storage import SupabaseStorageClient
from plaindr.clients.supabase_table import SupabaseTableClient
from plaindr.config import Settings
from plaindr.pipelines.feature.csv_loader import ScrapingTask
from plaindr.pipelines.feature.refiner import clean_markdown
from plaindr.pipelines.feature.run_result import PipelineResult
from plaindr.pipelines.feature.scraper import ScrapeErrorType, scrape_task
from plaindr.pipelines.feature.second_reading import confirm_same_policy
from plaindr.pipelines.inference.differ import compute_diff
from plaindr.utils.hashing import md5_hash
from plaindr.utils.url_guard import SsrfError, resolve_and_assert_public

logger = logging.getLogger(__name__)

_NO_COMPANY = UUID(int=0)


class _PageError(Exception):
    """The page can't be compared with its saved copy."""


def rescrape_user_policies(
    settings: Settings,
    scraper: ScraperProtocol,
    agent: AgentProtocol | None,
    storage: SupabaseStorageClient,
    result: PipelineResult,
) -> None:
    """Read the users' own pages again and record for each what was found.

    Policies that are also in the main library aren't listed here; the weekly
    run has already checked them. One bad page doesn't stop the others.
    """
    table = SupabaseTableClient(settings)
    rows = [r for r in table.list_rescrape_candidates() if r.get("id") and r.get("url")]
    logger.info("Checking %d policies added by users", len(rows))

    outcomes: Counter[str] = Counter()
    for row in rows:
        try:
            outcomes[_check(row, scraper, agent, storage, table)] += 1
        except OutOfCreditsError:
            result.out_of_credits = True
            break
        except Exception as e:
            if not isinstance(e, _PageError):
                logger.exception("Checking %s failed", row["url"])
            table.mark_user_policy_status(row["id"], "failed", error=str(e)[:500])
            outcomes["failed"] += 1
    if outcomes:
        logger.info("Policies added by users: %s", dict(outcomes))


def _check(
    row: dict,
    scraper: ScraperProtocol,
    agent: AgentProtocol | None,
    storage: SupabaseStorageClient,
    table: SupabaseTableClient,
) -> str:
    """Compare one page with its saved copy; returns the status it gets."""
    task = ScrapingTask(
        company_id=_NO_COMPANY,
        company_name="user-submitted",
        category="",
        policy_url=row["url"],
        policy_type="user_submitted",
    )
    text = _read(scraper, task, agent)
    path = row.get("storage_path")
    if not path or md5_hash(text) == row.get("content_hash"):
        table.mark_user_policy_status(row["id"], "unchanged")
        return "unchanged"

    saved = _saved_copy(storage, path)
    if saved is None:
        # Nothing to compare with. Better one false alarm than a missed change.
        status = "updated"
    else:
        confirmed = confirm_same_policy(scraper, task, saved, text)
        if confirmed is None:
            raise _PageError("The page now shows something else")
        text = confirmed
        status = "updated" if compute_diff(saved, text) else "unchanged"

    # Save the text even if only its formatting changed, so that next week the
    # quick comparison above is enough.
    owner, _, filename = path.rpartition("/")
    storage.upload_user_policy(owner, filename, text)
    table.update_user_policy_after_scrape(
        row["id"], content_hash=md5_hash(text), storage_path=path, status=status
    )
    return status


def _read(
    scraper: ScraperProtocol, task: ScrapingTask, agent: AgentProtocol | None
) -> str:
    # Checked every time: where a name points to can change after it was added.
    try:
        resolve_and_assert_public(task.policy_url)
    except SsrfError as e:
        raise _PageError(str(e)) from e
    page = scrape_task(scraper, task, agent=agent)
    if page.error_type is ScrapeErrorType.OUT_OF_CREDITS:
        raise OutOfCreditsError(page.error)
    if page.error or not page.raw_markdown:
        raise _PageError(page.error or "The page is empty")
    return clean_markdown(page.raw_markdown)


def _saved_copy(storage: SupabaseStorageClient, path: str) -> str | None:
    try:
        return storage.download_user_policy(path)
    except Exception:
        logger.warning("Could not read the saved copy %s", path, exc_info=True)
        return None
