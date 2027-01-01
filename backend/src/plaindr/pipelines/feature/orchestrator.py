"""The two runs of the pipeline: add new policies, and check the saved ones.

    ingest    CSV -> find missing pages -> scrape -> check -> save
    rescrape  saved policies -> scrape -> check -> confirm changes -> save

Each step is a module of its own: `scraper_clients` picks the service that
reads the pages, `scraper` reads them, `content_validator` recognises text that
isn't a policy, `second_reading` confirms changes, `policy_writer` saves and
`run_result` counts.
"""

import logging
from contextlib import ExitStack
from datetime import UTC, date, datetime
from pathlib import Path
from typing import NamedTuple

from plaindr.clients.policy_store import PolicyStore
from plaindr.clients.protocol import AgentProtocol, ScraperProtocol
from plaindr.clients.storage import SupabaseStorageClient
from plaindr.config import Settings
from plaindr.models.company import CompanyDocument
from plaindr.models.policy import PolicyDocument
from plaindr.pipelines.feature.content_validator import validate_content
from plaindr.pipelines.feature.csv_loader import ScrapingTask, load_and_explode
from plaindr.pipelines.feature.date_extractor import extract_effective_date
from plaindr.pipelines.feature.policy_writer import save_policy
from plaindr.pipelines.feature.refiner import (
    build_policy_document,
    clean_markdown,
    is_duplicate,
)
from plaindr.pipelines.feature.run_result import (
    CompletenessEntry,
    PipelineResult,
    write_completeness_report,
)
from plaindr.pipelines.feature.scraper import (
    ScrapeErrorType,
    ScrapeResult,
    scrape_batch,
    scrape_task,
    scrape_task_with_escalation,
)
from plaindr.pipelines.feature.scraper_clients import create_clients
from plaindr.pipelines.feature.second_reading import confirm_same_policy
from plaindr.pipelines.feature.url_discovery import discover_missing_urls
from plaindr.pipelines.feature.user_policy_rescrape import rescrape_user_policies
from plaindr.utils.hashing import md5_hash

logger = logging.getLogger(__name__)


def run_full_pipeline(
    csv_path: Path,
    settings: Settings,
) -> PipelineResult:
    """CSV -> discover -> scrape -> clean -> validate -> upsert to Supabase Storage.

    Full pipeline for ingesting policies from a CSV file.
    Includes pre-scrape URL discovery to catch policies missed by the CSV.
    """
    result = PipelineResult()
    storage = SupabaseStorageClient(settings)
    store = PolicyStore(storage, settings)
    store.load()

    with ExitStack() as stack:
        scraper, agent, discovery = create_clients(settings, stack)
        logger.info(
            "Pipeline using scraper_backend=%s (agent=%s, discovery=%s)",
            settings.scraper_backend,
            "available" if agent else "unavailable",
            "available" if discovery else "unavailable",
        )

        # 1. Load CSV and explode into tasks
        companies, tasks = load_and_explode(csv_path)
        result.tasks_from_csv = len(tasks)

        # 2. Register the companies that the store doesn't have yet
        new_companies = _reuse_known_companies(companies, tasks, store)
        result.companies_upserted = store.upsert_companies(new_companies)

        # 3. Pre-scrape URL discovery (requires Firecrawl)
        if discovery is not None:
            discovered_tasks = discover_missing_urls(discovery, tasks)
            result.tasks_from_discovery = len(discovered_tasks)
            if discovered_tasks:
                logger.info(
                    "URL discovery found %d additional policy URLs",
                    len(discovered_tasks),
                )
                tasks.extend(discovered_tasks)
        else:
            logger.info(
                "URL discovery skipped (no Firecrawl API key)",
            )

        # 4. Leave out pages that are already saved, so a run can be resumed
        new_tasks = [
            t for t in tasks if not store.get_policy_by_source_url(str(t.policy_url))
        ]
        if len(new_tasks) < len(tasks):
            logger.info(
                "Skipping %d URLs already in store, scraping %d new",
                len(tasks) - len(new_tasks),
                len(new_tasks),
            )
        result.tasks_total = len(new_tasks)

        # 5. Scrape and save the rest
        for scraped in scrape_batch(scraper, new_tasks, agent=agent):
            page = _accept(scraped, scraper, agent, result)
            if page is None:
                continue
            doc = build_policy_document(
                scraped.task, page.text, effective_date=page.effective_date
            )
            # Asked each time: one page can have two addresses in the same run
            if is_duplicate(doc, store.get_all_content_hashes()):
                result.policies_duplicate += 1
            else:
                save_policy(doc, settings, storage, store, result)

    # Reload the store so downstream consumers see updated data
    store.reload()
    logger.info("Pipeline complete: %s", result.summary())
    write_completeness_report(result, "ingest")
    return result


def _reuse_known_companies(
    companies: list[CompanyDocument], tasks: list[ScrapingTask], store: PolicyStore
) -> list[CompanyDocument]:
    """Give the tasks of known companies their saved id; returns the new companies.

    Every reading of the CSV makes up new ids, so the name decides. It has to be
    the same: a similar one may belong to another company.
    """
    known = {c.name.lower(): c for c in reversed(store.list_companies())}
    saved_ids = {c.id: known.setdefault(c.name.lower(), c).id for c in companies}
    for task in tasks:
        task.company_id = saved_ids[task.company_id]
    return [c for c in companies if saved_ids[c.id] == c.id]


def run_rescrape(settings: Settings) -> PipelineResult:
    """Re-scrape all known policies from Supabase Storage.

    Uses the full 3-tier scraping cascade with smart escalation.
    Detects and processes content changes.
    """
    result = PipelineResult()
    storage = SupabaseStorageClient(settings)
    store = PolicyStore(storage, settings)
    store.load()
    if not store.count_companies() or not store.count_policies():
        raise RuntimeError(
            f"Nothing to check: storage returned {store.count_companies()} "
            f"companies, {store.count_policies()} policies"
        )

    with ExitStack() as stack:
        scraper, agent, _discovery = create_clients(settings, stack)
        logger.info(
            "Rescrape using scraper_backend=%s (agent=%s)",
            settings.scraper_backend,
            "available" if agent else "unavailable",
        )

        policies = store.list_policies()
        result.tasks_total = len(policies)

        for policy in policies:
            _rescrape_policy(
                policy, scraper, agent, settings, storage, store, result
            )
            if result.out_of_credits:
                break

        # Users' own pages come last, and their failure must not fail the run:
        # by now the main library has been checked. Without credits, each of
        # them would be marked as failed although nothing is wrong with it.
        if not result.out_of_credits:
            try:
                rescrape_user_policies(settings, scraper, agent, storage, result)
            except Exception:
                logger.exception("The policies added by users were not checked")

    logger.info("Rescrape complete: %s", result.summary())
    write_completeness_report(result, "rescrape")
    return result


class _Page(NamedTuple):
    """Text that passed the quality check."""

    text: str
    effective_date: date | None


def _accept(
    scraped: ScrapeResult,
    scraper: ScraperProtocol,
    agent: AgentProtocol | None,
    result: PipelineResult,
) -> _Page | None:
    """Clean a scraped page and check that it is a policy.

    A page that isn't, such as marketing text or a login form, is read again in
    another way first. Returns None, and records why, if there is no usable text.
    """
    task = scraped.task
    url = str(task.policy_url)
    if not scraped.success:
        result.scrape_failed += 1
        if scraped.error_type is ScrapeErrorType.OUT_OF_CREDITS:
            result.out_of_credits = True
        _record_failure(
            result, url, scraped.error or "Unknown error", scraped.error_type.value
        )
        return None

    result.scrape_success += 1
    result.pdfs_extracted += scraped.pdf_extracted
    result.iframes_detected += len(scraped.iframe_content)

    raw = scraped.raw_markdown
    text = clean_markdown(raw)
    check = validate_content(text, url, task.policy_type)
    if not check.is_valid and scraped.tier_used in (1, 2):
        result.smart_escalations += 1
        reason = check.rejection_reason or "content validation failed"
        retry = scrape_task_with_escalation(scraper, task, reason, agent=agent)
        if retry.success:
            raw = retry.raw_markdown
            text = clean_markdown(raw)
            check = validate_content(text, url, task.policy_type)
            result.smart_escalation_recovered += check.is_valid

    if not check.is_valid:
        result.content_rejected += 1
        problem = f"Not a policy (score={check.score:.1f}): {check.rejection_reason}"
        logger.warning("%s: %s", url, problem)
        _record_failure(result, url, problem, "content_rejected")
        return None

    result.completeness_entries += [
        CompletenessEntry(
            level="LOW_CONFIDENCE",
            url=url,
            message=f"Accepted (score={check.score:.1f}) — {warning}",
        )
        for warning in check.warnings
    ]
    return _Page(text, extract_effective_date(raw))


def _record_failure(
    result: PipelineResult, url: str, message: str, error_type: str
) -> None:
    result.errors.append(f"[{error_type}] {url}: {message}")
    result.completeness_entries.append(
        CompletenessEntry(
            level="FAILED", url=url, message=message, error_type=error_type
        )
    )


def _rescrape_policy(
    policy: PolicyDocument,
    scraper: ScraperProtocol,
    agent: AgentProtocol | None,
    settings: Settings,
    storage: SupabaseStorageClient,
    store: PolicyStore,
    result: PipelineResult,
) -> None:
    """Read one saved policy's page again and save what changed.

    All ways of reading it are tried, since a page that was once simple may
    need a browser or the agent now.
    """
    url = str(policy.source_url)
    task = ScrapingTask(
        company_id=policy.author_id,
        company_name=policy.title,
        category="",
        policy_url=url,
        policy_type=policy.policy_type,
    )
    page = _accept(scrape_task(scraper, task, agent=agent), scraper, agent, result)
    if page is None:
        return

    text = confirm_same_policy(scraper, task, policy.content, page.text)
    if text is None:
        result.wrong_page += 1
        problem = "Kept the saved policy, the page shows something else"
        logger.warning("%s: %s", problem, url)
        _record_failure(result, url, problem, "wrong_page")
        return

    effective_date = (
        page.effective_date if text == page.text else extract_effective_date(text)
    )
    updated = policy.model_copy(
        update={
            "id": md5_hash(text),
            "content": text,
            "effective_date": effective_date or policy.effective_date,
            "scraped_at": datetime.now(UTC),
        }
    )
    save_policy(updated, settings, storage, store, result)
