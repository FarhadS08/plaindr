"""Logging setup shared by the API server and the scheduled jobs.

Railway takes the level of a line from its JSON ``level`` field. Plain text on
stderr, which is where Python logs by default, is shown as an error whatever
its real level is.
"""

import json
import logging
import os
import sys
from typing import TextIO

_PLAIN_FORMAT = "%(asctime)s %(levelname)s %(name)s %(message)s"

# These log every single request at INFO, with URLs that contain user ids.
_CHATTY_LOGGERS = ("httpx", "httpcore")


class RailwayFormatter(logging.Formatter):
    """One JSON object per line, in the shape Railway reads."""

    _LEVELS = {"WARNING": "warn", "CRITICAL": "error"}

    def format(self, record: logging.LogRecord) -> str:
        # The parent class adds the traceback, if there is one, to the message.
        return json.dumps(
            {
                "level": self._LEVELS.get(record.levelname, record.levelname.lower()),
                "message": super().format(record),
                "logger": record.name,
            },
            ensure_ascii=False,
        )


def configure_logging(
    stream: TextIO | None = None, as_json: bool | None = None
) -> None:
    """Send all log lines to stdout: as JSON on Railway, as plain text elsewhere."""
    if as_json is None:
        as_json = "RAILWAY_ENVIRONMENT_NAME" in os.environ

    handler = logging.StreamHandler(stream or sys.stdout)
    handler.setFormatter(
        RailwayFormatter() if as_json else logging.Formatter(_PLAIN_FORMAT)
    )
    logging.basicConfig(level=logging.INFO, handlers=[handler], force=True)
    for name in _CHATTY_LOGGERS:
        logging.getLogger(name).setLevel(logging.WARNING)
