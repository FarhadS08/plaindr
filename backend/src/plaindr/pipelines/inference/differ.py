"""Diff computation — what changed in the wording of a policy.

Pages are compared line by line on their wording only. Formatting, link
addresses, menus, buttons and "updated 3 days ago" labels are ignored, so
a redesigned page does not look like a changed policy.
"""

import re
from dataclasses import dataclass, field
from difflib import SequenceMatcher
from typing import Literal, NamedTuple

from plaindr.utils.hashing import normalize_for_meaning, without_non_ascii

# Only changes shorter than this can be two neighbouring buttons that the
# scraper joined the other way round.
_BUTTONS_MAX_CHARS = 60

# A longer line that also exists on the other side was only moved. Shorter
# ones ("30 days") can stand in several places and mean different things.
_MOVED_MIN_CHARS = 40

_CONTEXT_LINES = 3

# [text](url), where the text may hold one more link or image, or span lines.
# Pages are untrusted: in these patterns no text may match in two ways, and
# no part may run past the bracket that starts the next match.
_LINK_RE = re.compile(r"!?\[(?:[^\[\]]|\[[^\[\]]*\])*\]\([^()\n]*\)")
_IMAGE_RE = re.compile(r"!\[[^\[\]]*\]\([^()\n]*\)")
_LINK_TARGET_RE = re.compile(r"\]\([^()\n]*\)")
_LINE_BREAKS_RE = re.compile(r"[\\\s]+")

# Buttons and labels. A line counts as one only if nothing else is on it.
_LABEL_RE = re.compile(
    r"\b(?:accept|reject|decline|allow|manage|customi[sz]e|cookies?|preferences|"
    r"settings|close|cancel|save|submit|all|menu|search|loading|finished|"
    r"get started|sign ?up|sign ?in|log ?in|for free|contact sales|"
    r"(?:book|request|get) a demo|learn more|read more|show more|copy link|"
    r"copy link to heading|products?|resources|solutions|pricing|"
    r"table of contents|back to top|skip to (?:main )?content|"
    r"did this answer your question|(?:disappointed|neutral|smiley) reaction|"
    r"but first)\b",
    re.IGNORECASE,
)
_COOKIE_BANNER_RE = re.compile(
    r"^\W*by (?:clicking|continuing)\b.*\bcookies?\b", re.IGNORECASE
)
_RELATIVE_DATE_RE = re.compile(
    r"^\W*(?:(?:last )?(?:updated|edited|modified|published)\W+)?"
    r"(?:(?:over|about|almost|more than) )?"
    r"(?:(?:\d+|an?) (?:minute|hour|day|week|month|year)s? ago|"
    r"(?:last|this) (?:week|month|year)|yesterday|today|just now)\W*$",
    re.IGNORECASE,
)

# "Last updated: March 3, 2026", or only the date. Not "Effective: ...".
_MONTH = r"(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?"
_UPDATED_DATE_RE = re.compile(
    r"^\W*(?:(?:last )?(?:updated|edited|modified|revised|published)"
    r"(?: on| date)?\W*)?"
    rf"(?:{_MONTH} \d{{1,2}}(?:st|nd|rd|th)?,? \d{{4}}|"
    rf"\d{{1,2}}(?:st|nd|rd|th)? {_MONTH},? \d{{4}}|"
    r"\d{4}-\d\d-\d\d|\d\d?[/.]\d\d?[/.]\d{4})\W*$",
    re.IGNORECASE,
)


@dataclass
class DiffLine:
    """A single line in a diff hunk."""

    type: Literal["added", "removed", "unchanged", "context"]
    content: str
    old_line_number: int | None = None
    new_line_number: int | None = None


@dataclass
class DiffHunk:
    """A contiguous block of changes."""

    old_start: int
    old_count: int
    new_start: int
    new_count: int
    lines: list[DiffLine] = field(default_factory=list)


class _Line(NamedTuple):
    text: str
    wording: str  # letters and digits only, without link addresses


def compute_diff(
    old_content: str,
    new_content: str,
) -> list[DiffHunk]:
    """Compute structural diff between two policy versions.

    Returns no hunks when only formatting, page furniture, the order of
    paragraphs or the "last updated" date differ.

    Until December 2026 every non-ASCII character was deleted from a policy
    before it was saved. If the old copy has none, it may be from that time, so
    the new text is compared without them too: "€10" is no change from "10", but
    it is one from "$10". A copy that has some is compared as it is.
    """
    ascii_only = old_content.isascii()
    compared = without_non_ascii(new_content) if ascii_only else new_content
    if normalize_for_meaning(old_content) == normalize_for_meaning(compared):
        return []

    old = _policy_lines(old_content)
    new = _policy_lines(new_content, ascii_only=ascii_only)
    old_wording = {line.wording for line in old}
    new_wording = {line.wording for line in new}
    matcher = SequenceMatcher(
        None,
        [line.wording for line in old],
        [line.wording for line in new],
    )

    hunks = []
    for group in matcher.get_grouped_opcodes(_CONTEXT_LINES):
        old_number, new_number = group[0][1] + 1, group[0][3] + 1
        hunk = DiffHunk(old_number, 0, new_number, 0)
        for tag, i1, i2, j1, j2 in group:
            if tag == "equal":
                removed, added = [], []
                for line in new[j1:j2]:
                    hunk.lines.append(
                        DiffLine("context", line.text, old_number, new_number)
                    )
                    old_number, new_number = old_number + 1, new_number + 1
            else:
                removed = [x for x in old[i1:i2] if not _is_moved(x, new_wording)]
                added = [x for x in new[j1:j2] if not _is_moved(x, old_wording)]
                if _is_same_wording(removed, added):
                    continue
            for line in removed:
                hunk.lines.append(
                    DiffLine("removed", line.text, old_line_number=old_number)
                )
                old_number += 1
            for line in added:
                hunk.lines.append(
                    DiffLine("added", line.text, new_line_number=new_number)
                )
                new_number += 1
        hunk.old_count = old_number - hunk.old_start
        hunk.new_count = new_number - hunk.new_start
        if _changed_lines(hunk):
            hunks.append(hunk)

    changed = [line.content for hunk in hunks for line in _changed_lines(hunk)]
    if all(_UPDATED_DATE_RE.match(text) for text in changed):
        return []
    return hunks


def changed_wording(old_content: str, new_content: str) -> tuple[set[str], set[str]]:
    """The wording that is gone from the old version, and what is new.

    Without images and link addresses, which can differ on every visit.
    """
    gone, new = set(), set()
    for hunk in compute_diff(old_content, new_content):
        for line in _changed_lines(hunk):
            text = _LINK_TARGET_RE.sub("] ", _IMAGE_RE.sub("", line.content))
            (gone if line.type == "removed" else new).add(normalize_for_meaning(text))
    return gone, new


def diff_to_unified_text(hunks: list[DiffHunk]) -> str:
    """Convert structured hunks back to unified diff text."""
    lines: list[str] = []
    for hunk in hunks:
        header = (
            f"@@ -{hunk.old_start},{hunk.old_count} "
            f"+{hunk.new_start},{hunk.new_count} @@"
        )
        lines.append(header)
        for dl in hunk.lines:
            prefix = _type_to_prefix(dl.type)
            lines.append(f"{prefix}{dl.content}")
    return "\n".join(lines)


def diff_summary_stats(hunks: list[DiffHunk]) -> dict:
    """Compute summary statistics from diff hunks."""
    added = 0
    removed = 0
    for hunk in hunks:
        for line in hunk.lines:
            if line.type == "added":
                added += 1
            elif line.type == "removed":
                removed += 1

    return {
        "lines_added": added,
        "lines_removed": removed,
        "hunks": len(hunks),
    }


# ── Private helpers ──────────────────────────────────


def _policy_lines(content: str, *, ascii_only: bool = False) -> list[_Line]:
    """Split a page into the lines that carry its wording.

    With `ascii_only`, other characters stay in the text but not the wording.
    """
    content = _LINK_RE.sub(_on_one_line, content)
    prose: list[_Line] = []
    everything: list[_Line] = []
    for text in content.splitlines():
        visible = _IMAGE_RE.sub("", text)
        if ascii_only:
            visible = without_non_ascii(visible)
        wording = normalize_for_meaning(_LINK_TARGET_RE.sub("] ", visible))
        if not wording or _is_label(visible):
            continue
        line = _Line(text, wording)
        everything.append(line)
        if normalize_for_meaning(_LINK_RE.sub("", visible)):
            prose.append(line)

    # Lines that are nothing but links are menus, unless most of the page is
    # links: then it is an index of policies and the links are its content.
    prose_chars = sum(len(line.wording) for line in prose)
    total_chars = sum(len(line.wording) for line in everything)
    return prose if prose_chars >= total_chars / 2 else everything


def _on_one_line(link: re.Match[str]) -> str:
    text = link.group()
    return _LINE_BREAKS_RE.sub(" ", text) if "\n" in text else text


def _is_label(text: str) -> bool:
    return bool(
        not normalize_for_meaning(_LABEL_RE.sub("", text))
        or _RELATIVE_DATE_RE.match(text)
        or _COOKIE_BANNER_RE.match(text)
    )


def _is_moved(line: _Line, other_side: set[str]) -> bool:
    return len(line.wording) >= _MOVED_MIN_CHARS and line.wording in other_side


def _is_same_wording(removed: list[_Line], added: list[_Line]) -> bool:
    """True if a change only re-wraps lines or swaps two button labels.

    Scrapers join neighbouring buttons in varying order (`OKManage
    preferences` vs `Manage preferencesOK`). Having the same letters is not
    enough: `Customer indemnifies Provider` has those of the reverse, and
    `12 months` those of `21 months`.
    """
    old = "".join(line.wording for line in removed)
    new = "".join(line.wording for line in added)
    if old == new:
        return True
    return (
        len(old) == len(new) <= _BUTTONS_MAX_CHARS
        and not any(char.isdigit() for char in old)
        and new in old + old
    )


def _changed_lines(hunk: DiffHunk) -> list[DiffLine]:
    return [line for line in hunk.lines if line.type in ("added", "removed")]


def _type_to_prefix(
    line_type: Literal["added", "removed", "unchanged", "context"],
) -> str:
    """Map line type to unified diff prefix character."""
    if line_type == "added":
        return "+"
    if line_type == "removed":
        return "-"
    return " "
