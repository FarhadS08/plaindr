"""scripts/scrape_missing.py never removes a policy it can't replace."""

import importlib.util
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

import plaindr.pipelines.feature.policy_writer as writer
from plaindr.models.company import CompanyDocument
from plaindr.models.policy import PolicyDocument

SCRIPT = Path(__file__).parents[3] / "scripts" / "scrape_missing.py"
URL = "https://n8n.io/privacy"


def _text(years: int) -> str:
    return "# Privacy Policy\n\n" + "\n\n".join(
        f"## {n}. Your data\n\nUnder this privacy policy we keep personal data for "
        f"{years} years and may share it with third parties, see rule {n}."
        for n in range(1, 15)
    )


@pytest.fixture
def run():
    spec = importlib.util.spec_from_file_location("scrape_missing", SCRIPT)
    script = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(script)
    company = CompanyDocument(name="n8n")
    saved = PolicyDocument(
        id="0" * 32, author_id=company.id, title="n8n", policy_type="privacy",
        source_url=URL, content=_text(2), version=3, storage_path="n8n/privacy.md",
    )
    store, storage = MagicMock(), MagicMock()
    store.list_companies.return_value = [company]
    store.get_company_name.return_value = "n8n"
    store.get_policy_by_source_url.side_effect = {URL: saved}.get

    def _run(read) -> MagicMock:
        firecrawl = MagicMock()
        firecrawl.return_value.scrape.side_effect = read
        with (
            patch("dotenv.load_dotenv"),
            patch.object(script, "Settings", lambda: SimpleNamespace(
                policies_bucket="policies", firecrawl_api_key=MagicMock(),
            )),
            patch.object(script, "SupabaseStorageClient", lambda _s: storage),
            patch.object(script, "PolicyStore", lambda *_: store),
            patch.object(script, "FirecrawlClient", firecrawl),
            patch.object(script, "get_missing_urls", return_value=[]),
            patch.object(writer, "analyze_policy_change", side_effect=RuntimeError),
        ):
            script.main()
        return storage

    return _run


def test_pages_that_cannot_be_read_stay_as_they_are(run) -> None:
    storage = run(RuntimeError("blocked"))
    storage.delete.assert_not_called()
    storage.upload_policy.assert_not_called()


def test_the_old_text_is_archived_before_a_new_one_replaces_it(run) -> None:
    storage = run(lambda url: _text(5) if url == URL else "")
    storage.delete.assert_not_called()
    assert storage.upload_archive.call_args_list[0].args[:3] == (
        "n8n", "privacy", "v3.md",
    )
    folder, name, text = storage.upload_policy.call_args.args
    assert (folder, name) == ("n8n", "privacy.md")
    assert "version: 4\n" in text
    assert "company_id: ''" not in text
