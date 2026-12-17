"""Hybrid scraper must degrade to Firecrawl when Playwright can't launch."""

from __future__ import annotations

from contextlib import ExitStack
from unittest.mock import MagicMock

import pytest
from pydantic import SecretStr

import plaindr.clients.firecrawl as firecrawl_mod
import plaindr.clients.playwright as playwright_mod
from plaindr.pipelines.feature.orchestrator import _create_clients


class _BrokenPlaywright:
    exited = False

    def __init__(self, settings) -> None:
        pass

    def __enter__(self):
        raise RuntimeError("Executable doesn't exist at /ms-playwright/chromium")

    def __exit__(self, *exc) -> bool:
        type(self).exited = True
        return False


def _settings(fc_key: str) -> MagicMock:
    s = MagicMock()
    s.scraper_backend = "hybrid"
    s.firecrawl_api_key = SecretStr(fc_key)
    return s


def test_falls_back_to_firecrawl_when_launch_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fc = MagicMock(name="firecrawl")
    monkeypatch.setattr(firecrawl_mod, "FirecrawlClient", lambda s: fc)
    monkeypatch.setattr(playwright_mod, "PlaywrightClient", _BrokenPlaywright)

    with ExitStack() as stack:
        scraper, agent, discovery = _create_clients(_settings("fc-key"), stack)

    assert scraper is fc and agent is fc and discovery is fc
    assert _BrokenPlaywright.exited  # driver cleaned up after failed launch


def test_reraises_when_no_firecrawl_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(playwright_mod, "PlaywrightClient", _BrokenPlaywright)
    with ExitStack() as stack, pytest.raises(RuntimeError):
        _create_clients(_settings(""), stack)
