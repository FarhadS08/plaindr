"""Shared fixtures for the Plaindr test suite."""

import os
from datetime import date, datetime
from uuid import UUID

import pytest

from plaindr.config import Settings
from plaindr.models.company import CompanyDocument
from plaindr.models.policy import PolicyDocument
from plaindr.pipelines.feature.csv_loader import ScrapingTask
from plaindr.utils.hashing import md5_hash

# ── Settings ─────────────────────────────────────────────

# Tests never read the developer's .env or real keys from the shell, so they
# pass on any machine and can't reach a live service. Set on import because
# the first test module may already create the app.
Settings.model_config["env_file"] = None
for _name in Settings.model_fields:
    for _variable in (_name, _name.upper()):
        os.environ.pop(_variable, None)
os.environ["SUPABASE_URL"] = "https://example.supabase.co"
os.environ["SUPABASE_SERVICE_KEY"] = "test-only-not-a-key"

# ── Stable UUIDs for deterministic tests ─────────────────

COMPANY_ID = UUID("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")
AUTHOR_ID = COMPANY_ID


# ── Fixtures ─────────────────────────────────────────────


@pytest.fixture
def company() -> CompanyDocument:
    return CompanyDocument(
        id=COMPANY_ID,
        name="Acme Corp",
        category="coding",
        main_url="https://acme.example.com",
    )


@pytest.fixture
def scraping_task() -> ScrapingTask:
    return ScrapingTask(
        company_id=COMPANY_ID,
        company_name="Acme Corp",
        category="coding",
        policy_url="https://acme.example.com/privacy",
        policy_type="general",
    )


_FIXTURE_CONTENT = (
    "# Privacy Policy\n\n"
    "We respect your privacy. This policy describes how Acme Corp collects, "
    "uses, and protects your personal information and data when you use our services."
)


@pytest.fixture
def policy_document() -> PolicyDocument:
    return PolicyDocument(
        id=md5_hash(_FIXTURE_CONTENT),
        author_id=AUTHOR_ID,
        title="Acme Corp",
        policy_type="general",
        source_url="https://acme.example.com/privacy",
        content=_FIXTURE_CONTENT,
        version=1,
        effective_date=date(2025, 1, 15),
        scraped_at=datetime(2025, 1, 15, 12, 0, 0),
    )
