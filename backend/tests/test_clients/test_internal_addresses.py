"""No scraper may bring back a page from inside our own network."""

from types import SimpleNamespace

import httpx
import pytest

from plaindr.clients import _shared
from plaindr.clients.firecrawl import FirecrawlClient
from plaindr.clients.playwright import PlaywrightClient
from plaindr.utils import url_guard

INTERNAL = "169.254.169.254"

firecrawl = FirecrawlClient.__new__(FirecrawlClient)
playwright = PlaywrightClient.__new__(PlaywrightClient)


@pytest.fixture(autouse=True)
def public_names(monkeypatch):
    monkeypatch.setattr(url_guard, "_default_resolver", lambda host: ["93.184.216.34"])


@pytest.mark.parametrize(
    "fetch",
    [
        _shared.extract_pdf_from_url,
        firecrawl.extract_iframe_urls,
        firecrawl._find_next_page_url_html,
        playwright._find_next_page_html,
    ],
)
def test_a_redirect_to_an_internal_address_is_not_followed(fetch, monkeypatch):
    asked = []

    def answer(self, request: httpx.Request) -> httpx.Response:
        asked.append(request.url.host)
        if request.url.host == INTERNAL:
            return httpx.Response(200, text="secret")
        return httpx.Response(302, headers={"location": f"http://{INTERNAL}/"})

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", answer)
    monkeypatch.setattr(_shared.time, "sleep", lambda seconds: None)

    assert not fetch("https://example.com/privacy")
    assert set(asked) == {"example.com"}


def _page(url: str) -> SimpleNamespace:
    text = "<p>" + "Our privacy policy. " * 30 + "</p>"
    return SimpleNamespace(
        url=url, query_selector=lambda selector: None, content=lambda: text
    )


def test_the_browser_returns_nothing_from_an_internal_address():
    assert playwright._extract_body_markdown(_page(f"http://{INTERNAL}/")) == ""


def test_the_browser_returns_a_public_page():
    text = playwright._extract_body_markdown(_page("https://example.com/privacy"))
    assert "Our privacy policy." in text
