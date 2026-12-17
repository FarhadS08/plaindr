"""scripts/scheduled_rescrape.sh decides whether Railway shows a run red or green."""

import os
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).parents[3] / "scripts" / "scheduled_rescrape.sh"

# Stands in for `python`: the rescrape and the reload ping each exit as told.
FAKE_PYTHON = """#!/usr/bin/env bash
if [ "$1" = "-m" ]; then echo "RESCRAPE"; exit "${RESCRAPE_EXIT}"; fi
echo "RELOAD ${RELOAD_URL}"; exit "${RELOAD_EXIT}"
"""


@pytest.fixture
def run_script(tmp_path: Path):
    fake = tmp_path / "python"
    fake.write_text(FAKE_PYTHON)
    fake.chmod(0o755)

    def _run(
        rescrape: int = 0,
        reload: int = 0,
        backend_url: str = "https://api.test/",
        admin_token: str = "test-token",
    ) -> subprocess.CompletedProcess[str]:
        env = {
            "PATH": f"{tmp_path}:{os.environ['PATH']}",
            "RESCRAPE_EXIT": str(rescrape),
            "RELOAD_EXIT": str(reload),
            "BACKEND_URL": backend_url,
            "ADMIN_TOKEN": admin_token,
        }
        return subprocess.run(
            ["bash", str(SCRIPT)], env=env, capture_output=True, text=True, timeout=30
        )

    return _run


def test_good_run_is_green_and_refreshes_the_live_site(run_script) -> None:
    out = run_script()
    assert out.returncode == 0
    assert "RELOAD https://api.test/api/store/reload" in out.stdout


def test_failed_check_is_red_but_still_publishes_what_was_saved(run_script) -> None:
    out = run_script(rescrape=1)
    assert out.returncode != 0
    assert "RELOAD" in out.stdout


def test_failed_refresh_is_red(run_script) -> None:
    assert run_script(reload=1).returncode != 0


@pytest.mark.parametrize(
    ("missing", "named", "not_named"),
    [
        ({"backend_url": ""}, "BACKEND_URL", "ADMIN_TOKEN"),
        ({"admin_token": ""}, "ADMIN_TOKEN", "BACKEND_URL"),
    ],
)
def test_missing_setting_is_red_and_named(
    run_script, missing: dict[str, str], named: str, not_named: str
) -> None:
    out = run_script(**missing)
    assert out.returncode != 0
    assert named in out.stdout
    assert not_named not in out.stdout
    assert "test-token" not in out.stdout + out.stderr
