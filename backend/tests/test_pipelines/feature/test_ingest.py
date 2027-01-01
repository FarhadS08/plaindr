"""Adding policies from a CSV: nothing twice, nothing lost."""

from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
import yaml
from storage3.exceptions import StorageApiError

import plaindr.pipelines.feature.orchestrator as orch
from plaindr.clients.policy_store import PolicyStore
from plaindr.clients.protocol import OutOfCreditsError
from plaindr.pipelines.feature.run_result import PipelineResult

SETTINGS = SimpleNamespace(
    policies_bucket="policies", archive_bucket="archive", scraper_backend="playwright"
)
PRIVACY = "https://acme.com/privacy/en"
TERMS = "https://acme.com/terms/en"


def _text(url: str) -> str:
    return f"# Policy of {url}\n\n" + "\n\n".join(
        f"## {n}. Your data\n\nUnder this privacy policy and these terms of service, "
        f"rule {n} of {url} applies to personal data that we share with third parties."
        for n in range(1, 15)
    )


class _Storage:
    """Keeps the files in memory."""

    def __init__(self) -> None:
        self.files: dict[str, str] = {}

    def upload(self, _bucket: str, path: str, content: bytes, **_: str) -> None:
        self.files[path] = content.decode()

    def upload_policy(self, folder: str, name: str, content: str) -> None:
        self.files[f"{folder}/{name}"] = content

    def download_text(self, _bucket: str, path: str) -> str:
        if path not in self.files:
            raise StorageApiError("Object not found", "not_found", "404")
        return self.files[path]

    def download_all_policies(self) -> dict[str, str]:
        return {p: text for p, text in self.files.items() if p.endswith(".md")}

    def list_files(self, bucket: str, prefix: str = "") -> list[dict]:
        if bucket != SETTINGS.policies_bucket:
            return []
        return [{"name": p} for p in self.files if p.startswith(prefix)]


@pytest.fixture
def storage() -> _Storage:
    return _Storage()


@pytest.fixture
def ingest(storage: _Storage, tmp_path: Path):
    def run(*rows: str, read=_text) -> PipelineResult:
        csv = tmp_path / "tools.csv"
        csv.write_text("\n".join(["Tool Name,Category,URL,Privacy,ToS", *rows]))
        scraper = MagicMock()
        scraper.scrape_with_pagination.side_effect = read
        scraper.extract_iframe_urls.return_value = []
        with (
            patch.object(orch, "SupabaseStorageClient", lambda _s: storage),
            patch.object(orch, "create_clients", lambda *_: (scraper, None, None)),
            patch.object(orch, "write_completeness_report"),
        ):
            return orch.run_full_pipeline(csv, SETTINGS)

    return run


def _companies(storage: _Storage) -> dict[str, str]:
    entries = yaml.safe_load(storage.files["companies.yaml"])
    assert len({e["name"] for e in entries}) == len(entries)
    return {e["name"]: e["id"] for e in entries}


def test_a_second_run_does_not_add_the_companies_again(storage, ingest) -> None:
    ingest(f"Acme,coding,https://acme.com,{PRIVACY},")
    first = _companies(storage)

    result = ingest(
        f"ACME,coding,https://acme.com,{PRIVACY},{TERMS}",
        "Other,coding,https://other.com,https://other.com/privacy,",
    )

    assert result.companies_upserted == 1
    assert _companies(storage) == {**first, "Other": _companies(storage)["Other"]}
    store = PolicyStore(storage, SETTINGS)
    store.load()
    acme = store.get_company_by_name("Acme")
    assert {str(p.source_url) for p in store.get_policies_by_company(acme.id)} == {
        PRIVACY, TERMS,
    }


def test_two_rows_of_one_company_make_one_company(storage, ingest) -> None:
    ingest(
        f"Acme,coding,https://acme.com,{PRIVACY},",
        f"Acme,coding,https://acme.com,,{TERMS}",
    )
    assert list(_companies(storage)) == ["Acme"]


def test_pages_with_the_same_ending_get_files_of_their_own(storage, ingest) -> None:
    result = ingest(f"Acme,coding,https://acme.com,{PRIVACY},{TERMS}")

    assert result.policies_new == 2
    files = storage.download_all_policies()
    assert len(files) == 2
    assert f"source_url: {PRIVACY}\n" in files["acme/en.md"]
    assert any(f"source_url: {TERMS}\n" in text for text in files.values())
    assert ingest(f"Acme,coding,https://acme.com,{PRIVACY},{TERMS}").tasks_total == 0


def test_a_file_that_could_not_be_loaded_is_not_overwritten(storage, ingest) -> None:
    storage.files["acme/en.md"] = "no frontmatter"
    ingest(f"Acme,coding,https://acme.com,{PRIVACY},")
    assert storage.files["acme/en.md"] == "no frontmatter"
    assert len(storage.download_all_policies()) == 2


def test_each_page_is_saved_before_the_next_one_is_read(storage, ingest) -> None:
    def read(url: str) -> str:
        if url == TERMS:
            raise KeyboardInterrupt  # somebody stops the run
        return _text(url)

    with pytest.raises(KeyboardInterrupt):
        ingest(f"Acme,coding,https://acme.com,{PRIVACY},{TERMS}", read=read)
    assert "acme/en.md" in storage.files


def test_used_up_credits_still_end_the_run(storage, ingest) -> None:
    asked = []

    def read(url: str) -> str:
        asked.append(url)
        if len(asked) > 1:
            raise OutOfCreditsError("no credits")
        return _text(url)

    result = ingest(
        f"Acme,coding,https://acme.com,{PRIVACY},{TERMS}",
        "Other,coding,https://other.com,https://other.com/privacy,",
        read=read,
    )
    assert asked == [PRIVACY, TERMS]
    assert (result.out_of_credits, result.policies_new) == (True, 1)


def test_one_page_under_two_addresses_is_saved_once(storage, ingest) -> None:
    result = ingest(
        "Acme,coding,https://acme.com,https://acme.com/legal,https://www.acme.com/legal/",
        read=lambda _url: _text(PRIVACY),
    )

    assert (result.policies_new, result.policies_duplicate) == (1, 1)
    assert len(storage.download_all_policies()) == 1
