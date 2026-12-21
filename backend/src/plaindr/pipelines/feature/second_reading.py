"""Read a page again before believing that its policy has changed."""

import logging
from urllib.parse import urlparse

from plaindr.clients.protocol import ScraperProtocol
from plaindr.pipelines.feature.content_validator import validate_content
from plaindr.pipelines.feature.csv_loader import ScrapingTask
from plaindr.pipelines.feature.refiner import clean_markdown
from plaindr.pipelines.feature.scraper import scrape_task
from plaindr.pipelines.inference.differ import changed_wording, compute_diff
from plaindr.utils.similarity import same_document

logger = logging.getLogger(__name__)


def confirm_same_policy(
    scraper: ScraperProtocol,
    task: ScrapingTask,
    saved: str,
    cleaned: str,
) -> str | None:
    """Return the text to save for this policy, or None if it is another page.

    A policy that seems updated is read a second time, see _seen_twice.

    Text with nothing in common with the saved policy is usually another page:
    a click, a redirect or the AI agent went elsewhere. So read the page once
    more, without clicks, and only replace the policy if that second reading
    is the known policy, or agrees that all of it was rewritten.
    """
    url = str(task.policy_url)
    if same_document(saved, cleaned):
        if not compute_diff(saved, cleaned):
            return cleaned
        # The same way as before: without clicks, other parts would be missing.
        # No agent, which is slow, costs more and words things differently.
        second = scrape_task(scraper, task)
        again = clean_markdown(second.raw_markdown) if second.success else ""
        if not validate_content(again, url).is_valid:
            return cleaned
        kept = _seen_twice(saved, cleaned, again)
        if not compute_diff(saved, kept):
            logger.info("A second reading did not confirm the change: %s", url)
        return kept

    again = _scrape_again(scraper, url)
    if not validate_content(again, url).is_valid:
        return None
    if same_document(saved, again):
        return again
    if not same_document(cleaned, again):
        return None

    # Both readings agree. A removed policy often redirects to the homepage.
    parts = urlparse(url)
    if parts.path.strip("/"):
        homepage = _scrape_again(scraper, f"{parts.scheme}://{parts.netloc}")
        if same_document(homepage, cleaned):
            return None
    logger.info("Policy was rewritten completely: %s", url)
    return cleaned


def _seen_twice(saved: str, first: str, second: str) -> str:
    """Choose between two readings of a page that seems to have changed.

    Sites show different versions by country or at random, and pages load only
    in part, so a change counts if both readings have it.
    """
    gone_first, new_first = changed_wording(saved, first)
    gone_second, new_second = changed_wording(saved, second)
    if not (gone_first & gone_second or new_first & new_second):
        return saved
    if gone_second <= gone_first and len(new_second) <= len(new_first):
        return second  # closer to the saved policy, and not for lack of text
    return first


def _scrape_again(scraper: ScraperProtocol, url: str) -> str:
    """Read a page without clicking anything; empty if that fails."""
    try:
        return clean_markdown(scraper.scrape(url))
    except Exception:
        logger.warning("Second reading failed for %s", url, exc_info=True)
        return ""
