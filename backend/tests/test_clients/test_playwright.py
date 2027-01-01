"""Tests for PlaywrightClient — HTML-to-Markdown conversion and shared utilities."""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from plaindr.clients._shared import (
    extract_iframe_urls_from_html,
    find_next_page_url,
    find_next_page_url_html,
    is_policy_iframe,
)
from plaindr.clients.playwright import PlaywrightClient, _html_to_markdown


class TestHtmlToMarkdown:
    def test_preserves_headings(self):
        """HTML headings are converted to Markdown # syntax."""
        html = "<h1>Privacy Policy</h1><h2>Data Collection</h2><p>We collect data.</p>"
        md = _html_to_markdown(html)
        assert "# Privacy Policy" in md
        assert "## Data Collection" in md
        assert "We collect data" in md

    def test_strips_script_tags(self):
        """Script tags are removed entirely."""
        html = (
            "<p>Policy text</p>"
            "<script>alert('xss')</script>"
            "<p>More text</p>"
        )
        md = _html_to_markdown(html)
        assert "alert" not in md
        assert "Policy text" in md
        assert "More text" in md

    def test_strips_nav_tags(self):
        """Navigation elements are removed."""
        html = "<nav><a href='/'>Home</a></nav><p>Policy content here.</p>"
        md = _html_to_markdown(html)
        assert "Home" not in md
        assert "Policy content" in md

    def test_strips_footer_tags(self):
        """Footer elements are removed."""
        html = "<p>Policy</p><footer>Copyright 2026</footer>"
        md = _html_to_markdown(html)
        assert "Copyright" not in md
        assert "Policy" in md

    def test_preserves_lists(self):
        """HTML lists are converted to Markdown lists."""
        html = "<ul><li>Item one</li><li>Item two</li></ul>"
        md = _html_to_markdown(html)
        assert "Item one" in md
        assert "Item two" in md

    def test_preserves_links(self):
        """HTML links are converted to Markdown links."""
        html = '<p>See our <a href="/privacy">privacy policy</a>.</p>'
        md = _html_to_markdown(html)
        assert "privacy policy" in md

    def test_collapses_blank_lines(self):
        """Multiple blank lines are collapsed to double."""
        html = "<p>A</p><br><br><br><br><p>B</p>"
        md = _html_to_markdown(html)
        # Should not have more than 2 consecutive newlines
        assert "\n\n\n" not in md

    def test_empty_html(self):
        """Empty HTML returns empty string."""
        assert _html_to_markdown("") == ""

    def test_strips_style_tags(self):
        """Style tags are removed."""
        html = "<style>.policy { color: red; }</style><p>Real text</p>"
        md = _html_to_markdown(html)
        assert "color" not in md
        assert "Real text" in md


class TestSharedIframeFilter:
    def test_policy_iframe_accepted(self):
        assert is_policy_iframe("https://compliance.example.com/privacy-iframe")

    def test_tracking_iframe_rejected(self):
        assert not is_policy_iframe("https://www.google.com/recaptcha/api2")

    def test_youtube_rejected(self):
        assert not is_policy_iframe("https://www.youtube.com/embed/abc123")

    def test_dpa_iframe_accepted(self):
        assert is_policy_iframe("https://trust.example.com/dpa")


class TestSharedPaginationMarkdown:
    def test_finds_next_link(self):
        md = "Some content [next](https://example.com/page2) more content"
        result = find_next_page_url(md, "https://example.com/page1")
        assert result == "https://example.com/page2"

    def test_rejects_different_domain(self):
        md = "Content [next](https://evil.com/page2)"
        result = find_next_page_url(md, "https://example.com/page1")
        assert result is None

    def test_no_pagination(self):
        md = "Just regular policy content, no links."
        result = find_next_page_url(md, "https://example.com/page1")
        assert result is None

    def test_read_more_leads_to_another_text(self):
        md = "Our story. [Read more](https://example.com/blog/our-story)"
        assert find_next_page_url(md, "https://example.com/page1") is None


class TestSharedPaginationHtml:
    def test_finds_rel_next(self):
        html = '<link rel="next" href="/privacy/page2">'
        result = find_next_page_url_html(html, "https://example.com/privacy")
        assert result == "https://example.com/privacy/page2"

    def test_finds_next_link_text(self):
        html = '<a href="/terms/page2">Next</a>'
        result = find_next_page_url_html(html, "https://example.com/terms")
        assert result == "https://example.com/terms/page2"

    def test_rejects_different_domain(self):
        html = '<a href="https://evil.com/page2">Next</a>'
        result = find_next_page_url_html(html, "https://example.com/terms")
        assert result is None

    def test_no_pagination_found(self):
        html = "<p>Just a normal page</p>"
        result = find_next_page_url_html(html, "https://example.com/terms")
        assert result is None

    @pytest.mark.parametrize(
        "label",
        ["Next.js", "What's next", "Continue with Google", "Read more", "Home &gt;"],
    )
    def test_ordinary_links_are_not_the_next_page(self, label: str):
        """Vercel's menu links to "Next.js", which was added to its policy."""
        html = f'<a href="/elsewhere">{label}</a>'
        assert find_next_page_url_html(html, "https://example.com/terms") is None

    @pytest.mark.parametrize(
        "label",
        [
            "\n  Next\n", "Next page &raquo;", "next \u203a", "Continue &rarr;",
            "Page 2", "Next &#187;", "Next&nbsp;&#8594;", "Next &#x2192;",
            "Page 2 of 3",
        ],
    )
    def test_pagination_labels_are_followed(self, label: str):
        html = f'<a class="pager" href="/terms/2">{label}</a>'
        result = find_next_page_url_html(html, "https://example.com/terms")
        assert result == "https://example.com/terms/2"


class TestSharedIframeExtraction:
    def test_finds_policy_iframe(self):
        html = '<iframe src="https://compliance.example.com/privacy-embed"></iframe>'
        result = extract_iframe_urls_from_html(
            html, "https://example.com/privacy",
        )
        assert len(result) == 1
        assert "privacy-embed" in result[0]

    def test_filters_tracking_iframes(self):
        html = '<iframe src="https://www.google.com/recaptcha/api"></iframe>'
        result = extract_iframe_urls_from_html(
            html, "https://example.com/privacy",
        )
        assert len(result) == 0

    def test_resolves_relative_urls(self):
        html = '<iframe src="/legal/dpa-embed"></iframe>'
        result = extract_iframe_urls_from_html(
            html, "https://example.com/privacy",
        )
        assert len(result) == 1
        assert result[0] == "https://example.com/legal/dpa-embed"


class TestBrowserDied:
    """A dead browser used to send every later page to the paid service."""

    def _client(self, *launched: object) -> tuple[PlaywrightClient, MagicMock]:
        settings = SimpleNamespace(
            playwright_headless=True, playwright_screenshot_dir="unused",
            playwright_timeout_ms=1, playwright_navigation_timeout_ms=1,
        )
        with patch("plaindr.clients.playwright.sync_playwright") as start:
            launch = start.return_value.start.return_value.chromium.launch
            launch.side_effect = launched
            return PlaywrightClient(settings).__enter__(), launch

    @staticmethod
    def _browser(alive: bool, error: Exception | None = None) -> MagicMock:
        browser = MagicMock()
        browser.is_connected.return_value = alive
        browser.new_context.side_effect = error
        return browser

    def test_it_is_started_again(self) -> None:
        dead = self._browser(False, RuntimeError("browser has been closed"))
        fresh = self._browser(True)
        client, launch = self._client(dead, fresh)
        assert client._new_page() is fresh.new_context.return_value.new_page()
        client._new_page()
        assert launch.call_count == 2

    def test_an_error_of_a_living_browser_is_passed_on(self) -> None:
        client, launch = self._client(self._browser(True, RuntimeError("bad option")))
        with pytest.raises(RuntimeError, match="bad option"):
            client._new_page()
        assert launch.call_count == 1

    def test_a_failed_start_is_not_repeated_for_the_same_page(self) -> None:
        dead = self._browser(False, RuntimeError("browser has been closed"))
        client, launch = self._client(dead, OSError("no memory"))
        with pytest.raises(OSError, match="no memory"):
            client._new_page()
        assert launch.call_count == 2
