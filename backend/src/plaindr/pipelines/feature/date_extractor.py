"""Date extraction — pulls effective/update dates from raw policy Markdown.

Must be called on raw_markdown BEFORE cleaning, since cleaning
may strip date text along with surrounding noise.
"""

import re
from datetime import date, datetime

from dateutil import parser as dateutil_parser

# Keywords that precede a date on policy pages
_DATE_KEYWORDS = [
    "last updated",
    "last update",
    "last modified",
    "effective date",
    "effective",
    "updated on",
    "date of last revision",
    "last revised",
    "revised on",
    "posted on",
    "published on",
]

_MONTH = r"(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*"
_DAY = r"\d{1,2}(?:st|nd|rd|th)?"
_YEAR = r"(?:19|20)\d{2}(?!\d)"
_GAP = r"[\s,.]+"
_DATE = "|".join(
    [
        rf"{_YEAR}[-/.]\d{{1,2}}[-/.]\d{{1,2}}(?!\d)",  # 2026-12-11
        rf"\d{{1,2}}[-/.]\d{{1,2}}[-/.]{_YEAR}",  # 12/11/2026
        rf"{_MONTH}{_GAP}(?:{_DAY}{_GAP})?{_YEAR}",  # December 11, 2026
        rf"{_DAY}{_GAP}(?:of\s+)?{_MONTH}{_GAP}{_YEAR}",  # 11 December 2026
    ]
)

# A keyword with the date right after it; only punctuation, Markdown and "on",
# "as of" or "from" may stand between. Ordinary sentences use these words too:
# "may differ based on ...", "posted on our website ...".
_KEYWORD_PATTERN = re.compile(
    r"(?<![a-z])(?:"
    + "|".join(re.escape(kw).replace(r"\ ", r"\s+") for kw in _DATE_KEYWORDS)
    + rf")[\W_]{{0,12}}(?:(?:on|as\s+of|from)\b[\W_]{{0,6}})?({_DATE})",
    re.IGNORECASE,
)


def extract_effective_date(raw_markdown: str) -> date | None:
    """Extract the effective/update date from raw Markdown.

    The first keyword with a real date right after it counts.
    A month without a day means its first.
    """
    for match in _KEYWORD_PATTERN.finditer(raw_markdown):
        if found := _parse_date_string(match.group(1)):
            return found
    return None


def _parse_date_string(date_string: str) -> date | None:
    """Parse a date string in ISO, US, written, abbreviated or month-year form."""
    try:
        return dateutil_parser.parse(
            date_string, fuzzy=True, default=datetime(1900, 1, 1)
        ).date()
    except (ValueError, OverflowError):
        return None
