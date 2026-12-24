"""Log lines must reach Railway with their real level.

Python logs to stderr by default and Railway marks every stderr line as an
error, so 133,600 harmless lines hid the 22 real errors of a week.
"""

import io
import json
import logging

import pytest

from plaindr.utils.logs import configure_logging


@pytest.fixture(autouse=True)
def _restore_logging():
    root = logging.getLogger()
    handlers, level = root.handlers[:], root.level
    httpx_level = logging.getLogger("httpx").level
    yield
    root.handlers[:] = handlers
    root.setLevel(level)
    logging.getLogger("httpx").setLevel(httpx_level)


def _log_on_railway(write) -> list[dict]:
    out = io.StringIO()
    configure_logging(stream=out, as_json=True)
    write()
    return [json.loads(line) for line in out.getvalue().splitlines()]


def test_each_line_carries_its_own_level() -> None:
    log = logging.getLogger("plaindr.test")

    def write() -> None:
        log.info("checked %d pages", 3)
        log.warning("slow")
        log.error("broken")

    lines = _log_on_railway(write)
    assert [line["level"] for line in lines] == ["info", "warn", "error"]
    assert lines[0]["message"] == "checked 3 pages"
    assert lines[0]["logger"] == "plaindr.test"


def test_a_traceback_stays_in_one_entry() -> None:
    def write() -> None:
        try:
            raise ValueError("bad date")
        except ValueError:
            logging.getLogger("plaindr.test").exception("could not save")

    lines = _log_on_railway(write)
    assert len(lines) == 1
    assert lines[0]["message"].startswith("could not save\nTraceback")
    assert "ValueError: bad date" in lines[0]["message"]


def test_request_urls_of_the_http_client_are_not_logged() -> None:
    """They hold user ids, and there are thousands of them per run."""
    lines = _log_on_railway(
        lambda: logging.getLogger("httpx").info("HTTP Request: GET https://db/users/42")
    )
    assert lines == []


def test_plain_text_outside_railway() -> None:
    out = io.StringIO()
    configure_logging(stream=out, as_json=False)
    logging.getLogger("plaindr.test").info("hello")
    assert out.getvalue().rstrip().endswith("INFO plaindr.test hello")


def test_railway_is_recognised_and_gets_stdout(monkeypatch, capsys) -> None:
    monkeypatch.setenv("RAILWAY_ENVIRONMENT_NAME", "production")
    configure_logging()
    logging.getLogger("plaindr.test").info("hello")
    captured = capsys.readouterr()
    assert json.loads(captured.out)["level"] == "info"
    assert captured.err == ""
