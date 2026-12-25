"""Opening collapsed text must never take the scraper to another page.

In December 2026 the weekly job clicked everything marked as expandable,
site menus included. ElevenLabs' and Descript's terms were overwritten with
their homepages, and OpenAI's pages with a six-word cookie dialog.
"""

import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from types import SimpleNamespace

import pytest
from playwright.sync_api import Error as PlaywrightError

from plaindr.clients import playwright
from plaindr.clients._shared import left_the_page
from plaindr.clients.firecrawl import FirecrawlClient
from plaindr.clients.playwright import PlaywrightClient

POLICY = """
<header>
  <button aria-expanded="false" onclick="location='/home'">Products</button>
</header>
<nav><a class="expand-menu" href="/home">Solutions</a></nav>
<main>
  <h1>Terms of Service</h1><p>You keep your content.</p>
  <button aria-expanded="false" aria-haspopup="menu"
    onclick="location='/home'">EN</button>
  <a class="read-more" href="/home">Read more on our blog</a>
  <button aria-expanded="false"
    onclick="document.getElementById('more').hidden = false">Section 2</button>
  <p id="more" hidden>We may suspend accounts.</p>
  <details><summary>Section 3</summary><p>Disputes go to arbitration.</p></details>
  <details open><summary>Section 4</summary><p>Fees are final.</p></details>
  %s
</main>
<footer>
  <button aria-expanded="false" onclick="location='/home'">Manage cookies</button>
</footer>
"""
# A script that leaves the page in a way no rule about links can foresee.
SNEAKY = """<div class="expand" onclick="location='/home'">More</div>"""
PAGES = {
    "/terms": POLICY % "",
    "/sneaky": POLICY % SNEAKY,
    "/home": "<main><h1>Welcome</h1><p>Start for free today.</p></main>",
}


@pytest.fixture(scope="module")
def site() -> Iterator[str]:
    class Site(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            body = f"<!doctype html><body>{PAGES.get(self.path, '')}</body>".encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_args: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Site)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()


@pytest.fixture
def browser(tmp_path, monkeypatch) -> Iterator[PlaywrightClient]:
    # The test site runs on this computer, which the client refuses to read.
    monkeypatch.setattr(playwright, "resolve_and_assert_public", lambda url: url)
    client = PlaywrightClient(
        SimpleNamespace(
            playwright_headless=True,
            playwright_screenshot_dir=str(tmp_path),
            playwright_timeout_ms=5000,
            playwright_navigation_timeout_ms=5000,
        )
    )
    try:
        client.__enter__()
    except PlaywrightError:
        pytest.skip("Chromium is not installed")
    yield client
    client.__exit__(None, None, None)


class TestInARealBrowser:
    def test_opens_the_policy_text_and_leaves_menus_alone(self, browser, site) -> None:
        text = browser.scrape_with_actions(f"{site}/terms")
        assert "Terms of Service" in text
        assert "We may suspend accounts." in text
        assert "Disputes go to arbitration." in text
        assert "Fees are final." in text
        assert "Welcome" not in text

    def test_reads_again_without_clicks_if_a_click_still_left_the_page(
        self, browser, site
    ) -> None:
        text = browser.scrape_with_actions(f"{site}/sneaky")
        assert "Terms of Service" in text
        assert "Welcome" not in text


class FakeFirecrawl:
    """Answers like the Firecrawl SDK: script results, and where it ended."""

    def __init__(self, landed: str, ended: str) -> None:
        self.landed, self.ended = landed, ended
        self.calls: list[dict] = []

    def scrape(self, url: str, **options) -> SimpleNamespace:
        self.calls.append(options)
        if "actions" not in options:
            return SimpleNamespace(markdown="# Terms of Service")
        scripts = [a["script"] for a in options["actions"] if "script" in a]
        assert scripts[0] == "location.href", "must note the address before clicking"
        return SimpleNamespace(
            markdown=(
                "# Terms of Service, opened"
                if self.ended == self.landed
                else "# Home"
            ),
            actions={
                "javascriptReturns": [{"type": "string", "value": self.landed}]
                + [{"type": "unknown", "value": {"type": "undefined"}}]
                * len(scripts[1:])
            },
            metadata=SimpleNamespace(url=self.ended),
        )


def _firecrawl(landed: str, ended: str) -> tuple[FirecrawlClient, FakeFirecrawl]:
    client = FirecrawlClient.__new__(FirecrawlClient)
    client._app = FakeFirecrawl(landed, ended)
    return client, client._app


class TestThroughFirecrawl:
    def test_keeps_the_opened_text_when_it_stayed(self) -> None:
        client, app = _firecrawl("https://a.com/terms-of-use", "https://a.com/terms-of-use")
        assert client.scrape_with_actions("https://a.com/terms").endswith("opened")
        assert len(app.calls) == 1

    def test_reads_again_without_clicks_when_it_moved(self) -> None:
        client, app = _firecrawl("https://a.com/terms-of-use", "https://a.com/")
        assert client.scrape_with_actions("https://a.com/terms") == "# Terms of Service"
        assert len(app.calls) == 2


@pytest.mark.parametrize(
    ("landed", "ended", "left"),
    [
        ("https://a.com/terms", "https://a.com/terms/", False),
        ("https://a.com/terms", "https://a.com/terms#section-2", False),
        ("https://a.com/terms", "https://a.com/terms?tab=eu", False),
        ("https://a.com/terms", "https://a.com/", True),
        ("https://a.com/terms", "https://b.com/terms", True),
        (None, "https://a.com/terms", False),
    ],
)
def test_what_counts_as_leaving(landed: str | None, ended: str, left: bool) -> None:
    assert left_the_page(landed, ended) is left
