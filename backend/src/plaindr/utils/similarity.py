"""Telling an updated policy from a different page."""

import re

from plaindr.utils.hashing import without_non_ascii

# Share of the shorter text that must appear in the longer one. In the 140
# pages rewritten on 17 December 2026, wrong pages shared at most 11% with
# the saved policy and real updates at least 53%. Set near the updates: a
# wrong "no" only costs a second reading, a wrong "yes" loses the policy.
_SAME_DOCUMENT_SHARE = 0.5
_PHRASE_WORDS = 5

_LINK_TARGET_RE = re.compile(r"\]\([^()\n]*\)")
_WORD_RE = re.compile(r"[0-9a-z]+")


def _phrases(text: str) -> set[tuple[str, ...]]:
    text = without_non_ascii(text).lower()
    words = _WORD_RE.findall(_LINK_TARGET_RE.sub("] ", text))
    return {
        tuple(words[i : i + _PHRASE_WORDS])
        for i in range(len(words) - _PHRASE_WORDS + 1)
    }


def same_document(a: str, b: str) -> bool:
    """True if `b` can be a newer version of `a`, or `a` with a menu around it.

    Compares five-word phrases, so order and formatting don't matter.
    """
    phrases_a, phrases_b = _phrases(a), _phrases(b)
    shorter = min(len(phrases_a), len(phrases_b))
    return shorter > 0 and len(phrases_a & phrases_b) >= _SAME_DOCUMENT_SHARE * shorter
