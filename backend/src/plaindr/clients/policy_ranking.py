"""Order the policies of one company by how well they fit a question.

Only the first few policies are read for an answer, and some companies have
dozens. Most titles are just the company's name, so this compares the
question with the words in the address, without a model: spoken answers can't
wait for one.
"""

import math
import re
from urllib.parse import urlparse

from plaindr.models.policy import PolicyDocument

# Words in a question that point to one type of policy.
_TYPE_KEYWORDS: dict[str, list[str]] = {
    "privacy": ["privacy", "gdpr", "ccpa"],
    "tos": ["terms", "tos", "service", "agreement", "conditions", "who owns", "refund"],
    "security": ["security", "vulnerability", "breach", "encrypt", "certif", "soc 2"],
    "acceptable_use": ["acceptable", "use policy", "prohibited", "restrictions"],
}
# These are in questions about every type, so they only count on their own.
_PRIVACY_HINTS = ("data", "personal")

# Without any other sign, the documents that users actually compare come first.
_TYPE_PRIORITY: dict[str, int] = {
    "privacy": 0,
    "tos": 1,
    "security": 2,
    "acceptable_use": 3,
}

# A company's main documents answer most questions, also those that no address
# mentions. They outrank one vague match, but not a clear one.
_TYPE_BONUS = 1.0
_MAIN_PAGE_BONUS = 1.5
# An address made of nothing else is a main document: "/legal/consumer-terms".
_MAIN_PAGE_WORDS = re.compile(
    r"(?:(?:privacy|polic(?:y|ies)|terms|of|use|services?|conditions|security"
    r"|statement|notice|tos|consumer|row|general|en)(?:[-_]|$))+"
)

# Words that don't tell one document from another.
_IGNORED = frozenset(re.findall(
    r"\w+",
    "a about an and any are as at be by can could did do does for from get had has"
    " have how i if in into is it its may me my not of on or our say says should so"
    " tell that the their them they this to us was we what when which who will with"
    " would you your use used uses user users policy policies terms legal article"
    " articles html pdf www com data personal information service services",
))


def _stem(word: str) -> str:
    """Cut the ending, so that "deleting" and "deleted" are the same word."""
    if len(word) > 2 and word.endswith("s") and not word.endswith("ss"):
        word = word[:-1]
    for ending in ("ing", "ion", "ed", "er", "or", "e"):
        if word.endswith(ending) and len(word) - len(ending) >= 3:
            return word.removesuffix(ending)
    return word


# What people say, and what the addresses call it.
_SYNONYMS: dict[str, tuple[str, ...]] = {
    _stem(said): written
    for said, written in {
        "keep": ("store", "retention"),
        "kept": ("store", "retention"),
        "retain": ("store", "retention"),
        "retention": ("store",),
        "remove": ("delete",),
        "erase": ("delete",),
        "train": ("improve",),
        "acceptable": ("usage", "aup"),
        "allowed": ("acceptable", "usage", "aup"),
        "forbidden": ("acceptable", "usage", "aup"),
        "prohibited": ("acceptable", "usage", "aup"),
        "restrictions": ("acceptable", "usage", "aup"),
        "rules": ("acceptable", "usage", "aup"),
        "certified": ("certifications",),
        "hipaa": ("baa", "health"),
        "medical": ("health",),
        "patient": ("health",),
        "dpa": ("processing", "addendum"),
        "hosted": ("servers", "located"),
        "police": ("governmental", "requests"),
        "government": ("governmental",),
        "publish": ("publication",),
        "school": ("education",),
        "student": ("education",),
    }.items()
}

_DATE = re.compile(r"(?<!\d)((?:19|20)\d\d)(?:0[1-9]|1[0-2])(?:[0-2]\d|3[01])(?!\d)")
# "the old Gemini terms", but not "my previous chats" or "how old must I be"
_ASKS_FOR_OLD = re.compile(
    r"(?<!how )\b(?:archived|earlier|former|older|old|previous)(?: \w+){0,2}"
    r" (?:version|terms|polic|privacy)"
)


def rank_policies(
    question: str, policies: list[PolicyDocument], company: str
) -> list[PolicyDocument]:
    """Return all the policies of one company, the best fitting first."""
    asked = question.lower()
    words = {str(p.source_url): _address_words(p) for p in policies}
    names = {_company_label(p) for p in policies} | set(_split(company))
    topics = [
        {_stem(w) for w in (word, *_SYNONYMS.get(_stem(word), ()))}
        for word in set(_split(asked)) - _IGNORED - names
    ]
    types = _types_in(asked)
    asks_for_old = _ASKS_FOR_OLD.search(asked) is not None
    # A word that is in every address says nothing, a rare one a lot.
    weights = [
        math.log(1 + len(policies) / max(1, sum(bool(t & w) for w in words.values())))
        for t in topics
    ]

    def sort_key(policy: PolicyDocument) -> tuple[bool, float, int, int, str]:
        url = str(policy.source_url)
        found = words[url]
        score = sum(w for t, w in zip(topics, weights, strict=True) if t & found)
        if policy.policy_type in types:
            score += _TYPE_BONUS
        is_old = _is_old_version(url)
        if _is_main_page(url) or (is_old and asks_for_old):
            score += _MAIN_PAGE_BONUS
        outdated = is_old and not (
            asks_for_old or any(year in asked for year in _DATE.findall(url))
        )
        priority = _TYPE_PRIORITY.get(policy.policy_type, 99)
        return outdated, -score, priority, -policy.version, url

    return sorted(policies, key=sort_key)


def _types_in(asked: str) -> set[str]:
    """Policy types that a lowercase question points to."""
    found = {
        kind
        for kind, keywords in _TYPE_KEYWORDS.items()
        # "tos" is also inside "photos". The others may match part of a word,
        # as in "services" and "encrypted".
        if any(re.search(r"\btos\b" if k == "tos" else k, asked) for k in keywords)
    }
    if not found and any(hint in asked for hint in _PRIVACY_HINTS):
        return {"privacy"}
    return found


def _address_words(policy: PolicyDocument) -> set[str]:
    """Comparable words of the title and the address, without the company."""
    url = urlparse(str(policy.source_url))
    text = f"{policy.title} {url.netloc} {url.path} {url.query}"
    words = set(_split(text)) - _IGNORED - {_company_label(policy)}
    return {_stem(word) for word in words} | set(_DATE.findall(url.path))


def _company_label(policy: PolicyDocument) -> str:
    """The company in the host: "claude" in "privacy.claude.com"."""
    return (["", *urlparse(str(policy.source_url)).netloc.lower().split(".")])[-2]


def _split(text: str) -> list[str]:
    """Words without the 's of a name, also not its rest in an address."""
    return re.findall(r"[a-z0-9]{2,}", re.sub(r"['’]s\b", "", text.lower()))


def _is_main_page(url: str) -> bool:
    last = urlparse(url).path.rstrip("/").rsplit("/", 1)[-1]
    return _MAIN_PAGE_WORDS.fullmatch(last.lower()) is not None


def _is_old_version(url: str) -> bool:
    path = urlparse(url).path
    return "/archive" in path or _DATE.search(path) is not None
