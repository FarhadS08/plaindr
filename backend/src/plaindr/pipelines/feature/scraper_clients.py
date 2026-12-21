"""Which service reads the pages: Firecrawl, our own browser, or both."""

import contextlib
import logging
from contextlib import ExitStack

from plaindr.clients.protocol import (
    AgentProtocol,
    HybridScraper,
    ScraperProtocol,
    UrlDiscoveryProtocol,
)
from plaindr.config import Settings

logger = logging.getLogger(__name__)


def create_clients(
    settings: Settings,
    exit_stack: ExitStack,
) -> tuple[ScraperProtocol, AgentProtocol | None, UrlDiscoveryProtocol | None]:
    """Create scraper clients based on the configured backend.

    Returns (scraper, agent, discovery) where:
    - scraper: always available (Playwright, Firecrawl, or Hybrid)
    - agent: None if no Firecrawl API key (Tier 2 is skipped)
    - discovery: None if no Firecrawl API key (URL discovery is skipped)

    If the Playwright browser can't be launched (e.g. browsers not
    installed in the image) and a Firecrawl key is configured, we log a
    warning and degrade to Firecrawl-only instead of crashing the scrape.
    """
    # Loaded when needed: both libraries are large, and the API rarely scrapes.
    from plaindr.clients.firecrawl import FirecrawlClient

    backend = settings.scraper_backend

    if backend == "firecrawl":
        fc = FirecrawlClient(settings)
        return fc, fc, fc

    from plaindr.clients.playwright import PlaywrightClient

    fc: FirecrawlClient | None = None
    if settings.firecrawl_api_key.get_secret_value():
        fc = FirecrawlClient(settings)

    pw = PlaywrightClient(settings)
    try:
        exit_stack.enter_context(pw)
    except Exception:
        # A failed launch may leave the Playwright driver running.
        with contextlib.suppress(Exception):
            pw.__exit__(None, None, None)
        if fc is None:
            raise
        logger.warning(
            "Playwright launch failed (scraper_backend=%s) — falling back "
            "to Firecrawl-only scraping",
            backend,
            exc_info=True,
        )
        return fc, fc, fc

    if backend == "hybrid" and fc is not None:
        scraper: ScraperProtocol = HybridScraper(primary=pw, fallback=fc)
    else:
        scraper = pw

    # Firecrawl provides agent + discovery; None if no API key
    return scraper, fc, fc
