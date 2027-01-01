"""Firecrawl client — multi-tier agentic web scraping for policy pages.

Satisfies all three protocols:
- ScraperProtocol: scrape, scrape_with_actions, scrape_with_pagination,
                   extract_pdf, extract_iframe_urls
- AgentProtocol: agent_extract_policy (Spark AI agent)
- UrlDiscoveryProtocol: map_policy_urls (domain-level URL discovery)
"""

import logging
import re
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any
from urllib.parse import urlparse

import requests
from firecrawl import FirecrawlApp
from firecrawl.v2.utils.error_handler import FirecrawlError, PaymentRequiredError
from pydantic import BaseModel
from urllib3.exceptions import MaxRetryError, NewConnectionError, ReadTimeoutError

from plaindr.clients._shared import (
    COOKIE_SELECTORS,
    EXPAND_SCRIPT,
    extract_iframe_urls_from_html,
    extract_pdf_from_url,
    find_next_page_url,
    find_next_page_url_html,
    is_policy_iframe,
    left_the_page,
)
from plaindr.clients.protocol import (
    AgentTimeoutError,
    NoAnswerError,
    OutOfCreditsError,
)
from plaindr.config import Settings
from plaindr.utils.url_guard import public_http_client

logger = logging.getLogger(__name__)

# Firecrawl gives up on a page after five minutes at most, so its own answer
# comes first. Without a limit, a silent connection would block the whole run.
_PAGE_REQUEST_TIMEOUT = 360  # seconds
_PAGE_MAX_ATTEMPTS = 3
_PAGE_RETRY_BASE_DELAY = 0.5  # seconds, doubles each retry

_AGENT_TIMEOUT = 120  # seconds for the whole job
_AGENT_REQUEST_TIMEOUT = 60  # seconds for one request about it

# Re-export shared utilities for backward compatibility with existing tests
_is_policy_iframe = is_policy_iframe
_find_next_page_url = find_next_page_url


@contextmanager
def _credits_checked() -> Iterator[None]:
    """Turn Firecrawl's "payment required" into the error the pipeline knows."""
    try:
        yield
    except PaymentRequiredError as e:
        raise OutOfCreditsError("Firecrawl has no credits left") from e


def _is_timeout(error: Exception) -> bool:
    """Whether a request to Firecrawl got no answer, or no full one, in time."""
    if isinstance(error, FirecrawlError):
        return error.status_code in (408, 504)
    # requests reports an answer that stops halfway as a lost connection
    cut_off = isinstance(error, requests.ConnectionError) and any(
        isinstance(arg, ReadTimeoutError) for arg in error.args
    )
    return cut_off or isinstance(error, requests.Timeout)


@contextmanager
def _agent_timeouts_checked() -> Iterator[None]:
    """Turn a timeout into the error that isn't retried: the job may be running."""
    try:
        yield
    except Exception as e:
        if _is_timeout(e):
            raise AgentTimeoutError("Firecrawl didn't answer in time") from e
        raise


def _was_not_taken(error: Exception) -> bool:
    """Whether a request never got to Firecrawl, so nothing was paid for."""
    if isinstance(error, FirecrawlError):
        return error.status_code == 502
    refused = isinstance(error, requests.ConnectionError) and any(
        isinstance(arg, MaxRetryError) and isinstance(arg.reason, NewConnectionError)
        for arg in error.args
    )
    return refused or isinstance(error, requests.ConnectTimeout)


def _has_lost_answer(error: Exception) -> bool:
    """Whether Firecrawl may have read, and charged for, a page we never got."""
    if isinstance(error, FirecrawlError):
        # A server in between stopped waiting. 524 is Cloudflare's own code.
        return error.status_code in (504, 524)
    return isinstance(error, requests.RequestException)


def _request_page(request: Callable[..., Any], url: str, **options: Any) -> Any:
    """Send a request that costs credits, again only if it wasn't taken."""
    for attempt in range(1, _PAGE_MAX_ATTEMPTS + 1):
        try:
            with _credits_checked():
                return request(url, **options)
        except Exception as e:
            if not _was_not_taken(e):
                if _has_lost_answer(e):
                    raise NoAnswerError(f"No answer from Firecrawl: {e}") from e
                raise
            if attempt == _PAGE_MAX_ATTEMPTS:
                raise
        time.sleep(_PAGE_RETRY_BASE_DELAY * (2 ** (attempt - 1)))
    raise AssertionError("unreachable")


class PolicyExtraction(BaseModel):
    """Schema for Spark agent policy extraction output."""

    policy_text: str
    policy_title: str
    policy_type: str


class FirecrawlClient:
    """Wrapper around the Firecrawl SDK for policy scraping.

    Provides a 3-tier scraping cascade:
    1. Actions: Fixed browser actions (cookies, scroll, expand) — fast, cheap
    2. Spark Agent: AI navigates JS-heavy pages autonomously — smart, moderate cost
    3. Basic: Simple fetch + Markdown — fallback for static pages
    """

    def __init__(self, settings: Settings) -> None:
        api_key = settings.firecrawl_api_key.get_secret_value()
        # The library would repeat a request that timed out, and pay for the page
        # again. _request_page decides instead when to send one again.
        self._app = FirecrawlApp(
            api_key=api_key, timeout=_PAGE_REQUEST_TIMEOUT, max_retries=1
        )
        # Requests about an agent job are short, but scraping a page may take
        # minutes, so the agent's client has a limit of its own.
        self._agent_app = FirecrawlApp(
            api_key=api_key, timeout=_AGENT_REQUEST_TIMEOUT
        )

    def scrape(self, url: str) -> str:
        """Basic scrape — fetch URL and return Markdown.

        Requests Markdown format to preserve heading hierarchy
        of legal clauses. Strips non-main content by default.
        """
        result = _request_page(
            self._app.scrape,
            url,
            formats=["markdown"],
            only_main_content=True,
            max_age=0,  # read live, never a stored copy
        )
        markdown = result.markdown or ""
        if not markdown:
            logger.warning("No markdown returned for %s", url)
        return markdown

    def scrape_with_actions(self, url: str) -> str:
        """Agentic scrape — dismiss popups, scroll, expand, then extract.

        Runs a sequence of browser actions before content extraction
        to handle dynamic policy pages that require JS rendering,
        cookie consent dismissal, lazy-loading, or collapsed sections.

        Firecrawl constraints: max 50 actions, max 60s combined wait.

        Why executeJavascript instead of click: Firecrawl's `click` action
        hard-fails if the selector matches nothing on the page (which is the
        common case — most of ~130 company sites don't have every one of our
        cookie / expand selectors). Running `querySelectorAll(...).forEach(
        el => el.click())` is silent-safe when the set is empty, so the
        scrape keeps going instead of the whole run dying on missing UI.
        """
        def safe_click_script(selectors: str) -> str:
            # querySelectorAll on an empty match set is a no-op, so this
            # never throws — unlike Firecrawl's `click` action which
            # hard-fails on selector misses.
            escaped = selectors.replace("'", "\\'")
            return (
                "document.querySelectorAll('" + escaped + "')"
                ".forEach(function (el) { try { el.click(); } catch (e) {} });"
            )

        actions: list[dict] = [
            # 1. Wait for initial JS rendering, then note where we landed
            {"type": "wait", "milliseconds": 2000},
            {"type": "executeJavascript", "script": "location.href"},
            # 2. Dismiss cookie consent / GDPR banners (no-op if not present)
            {
                "type": "executeJavascript",
                "script": safe_click_script(COOKIE_SELECTORS),
            },
            {"type": "wait", "milliseconds": 500},
            # 3. Scroll down to trigger lazy-loaded content
            {"type": "scroll", "direction": "down", "amount": 5},
            {"type": "wait", "milliseconds": 1000},
            # 4. Expand collapsed "read more" / accordion sections
            {"type": "executeJavascript", "script": EXPAND_SCRIPT},
            {"type": "wait", "milliseconds": 500},
            # 5. Scroll back up so scrape captures full page
            {"type": "scroll", "direction": "up", "amount": 5},
            {"type": "wait", "milliseconds": 300},
            # 6. Final scrape to capture fully-rendered content
            {"type": "scrape"},
        ]
        result = _request_page(
            self._app.scrape,
            url,
            formats=["markdown"],
            actions=actions,
            wait_for=3000,
            max_age=0,
        )
        returns = (result.actions or {}).get("javascriptReturns") or []
        landed = returns[0].get("value") if returns else None
        ended = result.metadata.url if result.metadata else None
        if left_the_page(landed, ended):
            logger.warning(
                "A click left %s for %s; reading it again without clicks", url, ended,
            )
            return self.scrape(url)
        markdown = result.markdown or ""
        if not markdown:
            logger.warning("Agentic scrape returned no markdown for %s", url)
        return markdown

    # ── URL Discovery ──────────────────────────────────

    # Broad search terms for map() to catch all policy-related pages.
    # Includes regional compliance frameworks to maximize discovery.
    _MAP_SEARCH_TERMS = (
        "privacy policy terms of service terms of use data processing "
        "data protection cookie policy acceptable use security compliance "
        "GDPR CCPA CPRA DPA PIPEDA PDPA LGPD POPIA "
        "end user license agreement EULA "
        "biometric policy accessibility policy SLA "
        "data processing agreement cookie preferences"
    )

    # Maximum URLs to discover per domain. Set high to avoid
    # silent truncation for large companies with many policy pages.
    _MAP_URL_LIMIT = 200

    # URL path segments that indicate a policy page.
    _POLICY_URL_PATTERNS = re.compile(
        r"(?:privacy|terms|tos|legal|policies|policy|gdpr|ccpa|dpa|"
        r"cookie|acceptable.?use|compliance|security|eula|license|"
        r"data.?processing|data.?protection|user.?agreement)",
        re.IGNORECASE,
    )

    def map_policy_urls(self, domain_url: str) -> list[str]:
        """Discover policy-related URLs on a domain via Firecrawl map.

        Uses broad search terms and filters results by URL path
        segments to maximize recall without returning unrelated pages.
        Returns deduplicated, sorted list of discovered URLs.
        """
        try:
            result = _request_page(
                self._app.map,
                domain_url,
                search=self._MAP_SEARCH_TERMS,
                limit=self._MAP_URL_LIMIT,
            )
        except Exception as e:
            logger.warning("map() failed for %s: %s", domain_url, e)
            return []

        seen: set[str] = set()
        urls: list[str] = []
        for link in result.links or []:
            url = link.url if hasattr(link, "url") else str(link)
            if not url or not url.startswith("http"):
                continue
            # Normalize trailing slashes for dedup
            normalized = url.rstrip("/")
            if normalized in seen:
                continue
            # Keep only URLs whose path suggests policy content
            path = urlparse(url).path.lower()
            if self._POLICY_URL_PATTERNS.search(path):
                seen.add(normalized)
                urls.append(url)

        logger.info(
            "map() discovered %d policy URLs for %s",
            len(urls),
            domain_url,
        )
        return sorted(urls)

    # ── Spark AI Agent ───────────────────────────────

    def agent_extract_policy(
        self,
        url: str,
        policy_type: str = "general",
    ) -> str:
        """Use Spark AI agent to navigate a page and extract policy content.

        The agent autonomously clicks buttons, follows links, and finds
        the actual policy text on pages that use JS frameworks or require
        multi-step navigation to reach the policy document.

        This is the most expensive tier — used only when simpler
        approaches return empty or insufficient content.

        Raises AgentTimeoutError if the job takes longer than two minutes or
        Firecrawl doesn't answer a request in time.
        """
        prompt = (
            f"Navigate to this page and find the {policy_type} policy document. "
            "If the page has buttons or links to different policies, click on the "
            f"one most relevant to '{policy_type}'. "
            "Extract the FULL text of the policy in Markdown format, preserving "
            "all headings, sections, and legal text. Do not summarize."
        )
        logger.info("Spark agent navigating %s for %s policy", url, policy_type)
        with _credits_checked(), _agent_timeouts_checked():
            job = self._agent_app.agent(
                urls=[url],
                prompt=prompt,
                schema=PolicyExtraction.model_json_schema(),
                model="spark-1-mini",
                strict_constrain_to_urls=False,
                timeout=_AGENT_TIMEOUT,
            )
        if job.status == "processing":
            raise AgentTimeoutError(f"not finished after {_AGENT_TIMEOUT}s")
        text = job.data.get("policy_text", "") if isinstance(job.data, dict) else ""
        if text:
            logger.info(
                "Spark agent extracted %d chars from %s",
                len(text), url,
            )
        return text

    # ── PDF Extraction ───────────────────────────────

    def extract_pdf(self, url: str) -> str:
        """Download a PDF from a URL and extract text as Markdown.

        Delegates to shared PDF extraction utility.
        """
        return extract_pdf_from_url(url)

    # ── Iframe Detection ─────────────────────────────

    def extract_iframe_urls(self, url: str) -> list[str]:
        """Scrape a page and detect iframe src URLs that may contain policies.

        Uses httpx to fetch raw HTML and regex to find iframe sources.
        Returns list of absolute iframe URLs (may be empty).
        """
        try:
            with public_http_client(timeout=20) as client:
                response = client.get(url)
                response.raise_for_status()
                html = response.text
        except Exception as e:
            logger.warning(
                "Failed to fetch HTML for iframe detection at %s: %s",
                url, e,
            )
            return []

        return extract_iframe_urls_from_html(html, url)

    # ── Multi-page Detection ─────────────────────────

    def scrape_with_pagination(self, url: str) -> str:
        """Scrape a policy page and follow pagination links.

        Some companies split policies across multiple pages with
        "Next", "Continue", or numbered pagination. This method
        detects pagination and concatenates all pages.

        Uses two-layer detection:
        1. Markdown-level regex for rendered pagination links
        2. HTML-level fallback that fetches raw HTML and finds
           <a> tags with pagination text/attributes
        """
        all_content: list[str] = []
        visited: set[str] = set()
        current_url = url
        max_pages = 10  # Safety limit to prevent infinite loops

        for page_num in range(max_pages):
            if current_url in visited:
                break
            visited.add(current_url)

            markdown = self.scrape_with_actions(current_url)
            if not markdown.strip():
                break

            all_content.append(markdown)

            # Layer 1: Try Markdown-level pagination detection
            next_url = find_next_page_url(markdown, current_url)

            # Layer 2: HTML fallback if Markdown detection fails
            if not next_url:
                next_url = self._find_next_page_url_html(current_url)

            if not next_url or next_url in visited:
                if page_num == 0:
                    logger.debug(
                        "No pagination detected for %s", url,
                    )
                break
            current_url = next_url
            logger.info(
                "Following pagination link to page %d: %s",
                page_num + 2,
                current_url,
            )

        if len(all_content) > 1:
            logger.info(
                "Concatenated %d pages for %s (%d total chars)",
                len(all_content),
                url,
                sum(len(c) for c in all_content),
            )

        return "\n\n".join(all_content)

    def _find_next_page_url_html(self, url: str) -> str | None:
        """Fallback pagination detection via raw HTML."""
        try:
            with public_http_client(timeout=15) as client:
                response = client.get(url)
                response.raise_for_status()
                html = response.text
        except Exception as e:
            logger.debug(
                "HTML pagination fallback failed for %s: %s", url, e,
            )
            return None

        return find_next_page_url_html(html, url)
