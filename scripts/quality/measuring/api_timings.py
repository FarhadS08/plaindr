"""Times the API's busiest reads, without a network or a database.

    uv run python api_timings.py <file for the result>

Runs the real app on a generated set of policies about the size of production.
Everything from reading the stored files to writing the JSON is the app's own
code; only the storage behind it is made up.

Main's copy of this script also measures the builds of pull requests. So a pull
request can't rename what is imported from plaindr below in one go: keep the old
name working in the first one, change this script in it too, and remove the old
name in the next.
"""

import hashlib
import json
import statistics
import sys
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID

import yaml
from fastapi.testclient import TestClient

from plaindr.api.app import create_app
from plaindr.api.dependencies import get_policy_store, get_settings
from plaindr.clients.policy_store import PolicyStore

COMPANIES = 150
POLICIES = 500
CHANGES = 120
PARAGRAPHS_PER_POLICY = 60

WARM_UP_REQUESTS = 10
TIMED_REQUESTS = 100

# The addresses the website's dashboard asks for.
ENDPOINTS = {
    "api_policies_ms": "/api/policies",
    "api_companies_ms": "/api/companies",
    "api_recent_changes_ms": "/api/diffs/recent?limit=90",
}

PARAGRAPH = (
    "We collect the information you give us, keep it for as long as your account "
    "exists, and share it only with the providers that run this service for us."
)
START = datetime(2026, 1, 1, tzinfo=UTC)


def md5(text: str) -> str:
    return hashlib.md5(text.encode(), usedforsecurity=False).hexdigest()


def company_id(number: int) -> str:
    return str(UUID(int=number + 1))


def source_url(number: int) -> str:
    return f"https://company-{number % COMPANIES}.example.com/legal/{number}"


def companies_file() -> str:
    return yaml.safe_dump(
        [
            {
                "id": company_id(number),
                "name": f"Company {number}",
                "slug": f"company-{number}",
                "category": "coding",
                "main_url": f"https://company-{number}.example.com",
            }
            for number in range(COMPANIES)
        ]
    )


def policy_file(number: int) -> str:
    details = {
        "source_url": source_url(number),
        "company_id": company_id(number % COMPANIES),
        "content_hash": md5(f"policy {number}"),
        "title": f"Privacy policy {number}",
        "policy_type": "privacy",
        "version": 1,
        "scraped_at": (START + timedelta(hours=number)).isoformat(),
        "summary": PARAGRAPH,
    }
    text = "\n\n".join(
        f"## Section {section}\n\n{PARAGRAPH}"
        for section in range(PARAGRAPHS_PER_POLICY)
    )
    return f"---\n{yaml.safe_dump(details)}---\n\n{text}\n"


def change_file(number: int) -> str:
    old, new = md5(f"old {number}"), md5(f"policy {number}")
    changed_lines = "\n".join(f"-{PARAGRAPH}\n+{PARAGRAPH}" for _ in range(20))
    return json.dumps(
        {
            "id": f"{old}_{new}",
            "source_url": source_url(number),
            "author_id": company_id(number % COMPANIES),
            "old_version_id": old,
            "new_version_id": new,
            "old_version": 1,
            "new_version": 2,
            "diff_text": changed_lines,
            "stats": {"lines_added": 20, "lines_removed": 20, "hunks": 1},
            "analysis": {
                "summary": PARAGRAPH,
                "key_changes": [
                    {
                        "section": "Sharing",
                        "change_type": "modified",
                        "description": PARAGRAPH,
                        "severity": "warning",
                    }
                ],
                "consequences": PARAGRAPH,
                "risk_level": "medium",
            },
            "computed_at": (START + timedelta(hours=number)).isoformat(),
        }
    )


class GeneratedStorage:
    """Answers like the storage client, from files made up above."""

    def __init__(self, policies_bucket: str, archive_bucket: str) -> None:
        self._buckets = {
            policies_bucket: {
                "companies.yaml": companies_file(),
                **{f"policy-{n}.md": policy_file(n) for n in range(POLICIES)},
            },
            archive_bucket: {f"{n}.json": change_file(n) for n in range(CHANGES)},
        }
        self._policies_bucket = policies_bucket

    def download_text(self, bucket: str, path: str) -> str:
        return self._buckets[bucket][path]

    def list_files(self, bucket: str, prefix: str = "") -> list[dict]:
        return [{"name": name} for name in self._buckets[bucket]]

    def download_all_policies(self) -> dict[str, str]:
        files = self._buckets[self._policies_bucket]
        return {name: text for name, text in files.items() if name.endswith(".md")}


def client_with_generated_policies() -> TestClient:
    settings = get_settings()
    storage = GeneratedStorage(settings.policies_bucket, settings.archive_bucket)
    store = PolicyStore(storage, settings)
    store.load()

    app = create_app()
    app.dependency_overrides[get_policy_store] = lambda: store
    # Not used as a context manager: that would run the app's start-up, which
    # connects to the real storage.
    return TestClient(app)


def median_ms(client: TestClient, address: str) -> float:
    durations = []
    for _ in range(WARM_UP_REQUESTS + TIMED_REQUESTS):
        started = time.perf_counter()
        response = client.get(address)
        durations.append((time.perf_counter() - started) * 1000)
        # An error or an empty list would look wonderfully fast.
        response.raise_for_status()
        if not response.json():
            raise RuntimeError(f"{address} answered with nothing")
    return statistics.median(durations[WARM_UP_REQUESTS:])


def main() -> None:
    client = client_with_generated_policies()
    timings = {name: median_ms(client, address) for name, address in ENDPOINTS.items()}
    Path(sys.argv[1]).write_text(json.dumps(timings), encoding="utf-8")


if __name__ == "__main__":
    main()
