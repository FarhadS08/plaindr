"""MD5 content hashing for deduplication and change detection."""

import hashlib
import re
import unicodedata


def md5_hash(content: str) -> str:
    """Generate an MD5 hex digest of the given content string.

    Used as the unique ID for PolicyDocument records.
    Enables deduplication (same content = same hash) and
    weekly change detection (content changed = new hash).
    """
    return hashlib.md5(content.encode("utf-8")).hexdigest()


# HTML tags are stripped first so a tag *name* (e.g. "div") never leaks into
# the meaning signature. Only real tags: "x < 5 ... y > 6" and <a@b.com> are
# text. Pages are untrusted, so a tag may not run past the next bracket.
_HTML_TAG_RE = re.compile(r"</?[a-z][a-z0-9-]*(?:\s+[a-z:-]+=[^<>]*|\s*/?)>")

# é -> e, and no accents that stand on their own: scrapers mix both ways to
# write one letter. A table, because unicodedata.normalize takes seconds to
# sort a pile of accents, and pages are untrusted.
_PLAIN = {
    code: unicodedata.normalize("NFD", chr(code))[0]
    for code in (*range(0x00C0, 0x0250), *range(0x1E00, 0x1F00))
} | dict.fromkeys(range(0x0300, 0x0370)) | {ord("≥"): ">=", ord("≤"): "<="}

# What carries meaning: letters, digits, and the few signs that change what a
# number says. Everything else is layout or punctuation.
_MEANING_RE = re.compile(
    r"[^\W_]+"
    r"|(?<=\d)[.:/](?=\d)"  # 2.5, 10:30, 24/7
    r"|(?<=\d),(?=\d)(?!\d{3}(?!\d))"  # 2,5 but not the comma in 1,000
    r"|(?<=\d) ?-(?= ?\d)"  # 3-5
    r"|(?<=\d) ?%"
    r"|\$(?= ?\d)"
    r"|[\u00A2-\u00A5\u20A0-\u20CF]"  # other currencies, also after a number
    r"|[<>]=(?!=)"  # at least/at most
    r"|[<>](?=\d)|(?<=\w )[<>](?= \d)"  # under/over 18, not a "> 1." quote
)


def without_non_ascii(content: str) -> str:
    """The text as it was saved until December 2026, without any €, é or ≥.

    To compare a page with a copy from that time.
    """
    return re.sub(r"[^\S\n]+", " ", re.sub(r"[^\x00-\x7F]+", "", content))


def normalize_for_meaning(content: str) -> str:
    """Reduce text to its meaning core — the single source of truth for
    "did the meaning change?".

    Lowercases, removes HTML tags and accents, then drops whitespace, markdown
    syntax and punctuation. The result is invariant to formatting and
    punctuation drift but still sensitive to any word or number change::

        "We collect data, sharing it."  -> "wecollectdatasharingit"
        "We collect data sharing  it"    -> "wecollectdatasharingit"   (same)
        "*Retention*: 30 days"           -> "retention30days"
        "Retention: 90 days"             -> "retention90days"          (differs)
        "$1,000"                          -> "$1000"
        "$1000"                          -> "$1000"                    (same)
        "2.5%"                            -> "2.5%"
        "25%"                             -> "25%"                     (differs)
        "€10"                             -> "€10"
        "10 £"                            -> "10£"                     (differs)
        "≥ 18"                            -> ">=18"
        "> 18"                            -> ">18"                     (differs)

    Used by :func:`semantic_hash` and by the diff engine's document-level
    phantom guard, so both agree on what counts as a real change.
    """
    text = _HTML_TAG_RE.sub("", content.lower()).translate(_PLAIN)
    return "".join(_MEANING_RE.findall(text)).replace(" ", "")


def semantic_hash(content: str) -> str:
    """MD5 of the meaning signature (see :func:`normalize_for_meaning`).

    Two documents with the same semantic_hash are equivalent in meaning
    regardless of formatting or punctuation — the guard against declaring
    a policy "changed" when only the scraper's markdown output varied
    between runs (trailing whitespace, `:to` vs `: to`, `data,sharing`
    vs `data, sharing`, smart quotes, list-bullet drift, …).
    """
    return hashlib.md5(
        normalize_for_meaning(content).encode("utf-8")
    ).hexdigest()
