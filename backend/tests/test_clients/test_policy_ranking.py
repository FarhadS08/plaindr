"""Which policies of one company answer a question best.

The addresses are real ones: nearly every title is only the company's name,
so the address has to tell the documents apart.
"""

from uuid import UUID

import pytest

from plaindr.clients.policy_ranking import rank_policies
from plaindr.models.policy import PolicyDocument
from plaindr.utils.hashing import md5_hash

_HELP = "https://privacy.claude.com/en/articles"
_CLAUDE = {
    f"{_HELP}/10023650-anthropic-s-policy-for-governmental-requests": "privacy",
    f"{_HELP}/7996866-what-happens-to-my-organization-s-data": "privacy",
    f"{_HELP}/10015870-what-certifications-has-anthropic-obtained": "privacy",
    f"{_HELP}/10015887-what-is-your-approach-to-gdpr-or-related-issues": "privacy",
    f"{_HELP}/10023541-what-cookies-does-anthropic-use": "privacy",
    f"{_HELP}/10023548-how-long-do-you-store-my-data": "privacy",
    f"{_HELP}/10023580-is-my-data-used-for-model-training": "privacy",
    f"{_HELP}/10023660-deleting-claude-accounts": "privacy",
    f"{_HELP}/10030352-what-personal-data-will-be-processed-by-computer-use": "privacy",
    f"{_HELP}/11186740-does-claude-use-my-location": "privacy",
    f"{_HELP}/7996890-where-are-your-servers-located": "privacy",
    f"{_HELP}/9265372-who-owns-and-manages-the-data-of-my-team": "privacy",
    f"{_HELP}/9301722-updates-to-our-acceptable-use-policy-now-usage-policy": "tos",
    "https://www.anthropic.com/legal/consumer-terms": "tos",
    "https://www.anthropic.com/legal/privacy": "security",
}
_GOOGLE = {
    "https://cloud.google.com/terms/data-processing-terms-20180313": "tos",
    "https://policies.google.com/privacy": "privacy",
    "https://policies.google.com/terms": "tos",
    "https://policies.google.com/terms/archive/20171025": "tos",
    "https://policies.google.com/terms/archive/20220105-20240522": "tos",
    "https://policies.google.com/terms/generative-ai/use-policy": "tos",
    "https://policies.google.com/terms/information-requests": "tos",
}


def _ranked(question: str, library: dict[str, str]) -> list[str]:
    policies = [
        PolicyDocument(
            id=md5_hash(url),
            author_id=UUID(int=1),
            title="Claude",
            policy_type=kind,
            source_url=url,
            content="x" * 60,
        )
        for url, kind in library.items()
    ]
    return [str(p.source_url) for p in rank_policies(question, policies, "Claude")]


@pytest.mark.parametrize(("question", "address"), [
    ("What is Claude's acceptable use policy?", "usage-policy"),
    ("What is prohibited on Claude?", "usage-policy"),
    ("What are the rules of Claude?", "usage-policy"),
    ("How long does Claude keep my data?", "how-long-do-you-store"),
    ("Does Claude train on my chats?", "model-training"),
    ("Is Claude certified?", "certifications"),
    ("How can I remove my Claude account?", "deleting-claude-accounts"),
    ("Where is my Claude data hosted?", "servers-located"),
])
def test_the_page_about_the_question_comes_first(question: str, address: str) -> None:
    assert address in _ranked(question, _CLAUDE)[0]


@pytest.mark.parametrize(("question", "address"), [
    ("Who owns the output I create with Claude?", "consumer-terms"),
    ("What does Claude's privacy policy say?", "legal/privacy"),
    ("What does Claude say about minors?", "consumer-terms"),
    ("Does Claude sell my personal data?", "legal/privacy"),
])
def test_the_main_documents_are_among_the_first(question: str, address: str) -> None:
    assert any(url.endswith(address) for url in _ranked(question, _CLAUDE)[:3])


@pytest.mark.parametrize("question", [
    "Compare Claude's and ChatGPT's privacy policies",
    "What’s Claude’s policy on refunds?",
])
def test_the_s_after_a_name_is_not_a_topic(question: str) -> None:
    """Two addresses have an "s" of their own: "anthropic-s-policy"."""
    assert not any("-s-" in url for url in _ranked(question, _CLAUDE)[:3])


def test_the_company_name_is_not_a_topic() -> None:
    """Otherwise any address with the name in it beats the main documents."""
    first = _ranked("What does Anthropic say about Claude?", _CLAUDE)[:2]
    assert {url.rsplit("/", 1)[1] for url in first} == {"consumer-terms", "privacy"}


@pytest.mark.parametrize("question", [
    "What are the terms of Google Gemini?",
    "How does Google Gemini process data?",
    "How old must I be to use Google Gemini?",
    "How old do the terms say I must be?",
    "Does Google Gemini keep my previous chats?",
    "Does Google Gemini delete archived chats?",
])
def test_old_versions_come_after_the_current_ones(question: str) -> None:
    assert all("20" in url for url in _ranked(question, _GOOGLE)[-3:])


@pytest.mark.parametrize("question", [
    "What did the terms of Google Gemini say in 2017?",
    "Show me the archived terms of Google Gemini from 2017",
])
def test_an_old_version_is_found_when_asked_for(question: str) -> None:
    assert _ranked(question, _GOOGLE)[0].endswith("20171025")


@pytest.mark.parametrize("question", [
    "Show me the old version of the terms",
    "What did the old Google Gemini terms say?",
    "What was in the previous terms?",
])
def test_old_versions_are_not_held_back_when_asked_for(question: str) -> None:
    assert any("archive" in url for url in _ranked(question, _GOOGLE)[:4])


_MICROSOFT = {
    "https://www.microsoft.com/en-gb/privacy/privacystatement": "privacy",
    "https://www.microsoft.com/en-us/legal/terms-of-use": "tos",
    "https://www.microsoft.com/en-us/security": "security",
}


def test_a_main_page_is_recognised_without_hyphens() -> None:
    """In a comparison of four, only the first two of each company are read."""
    question = "Do Claude, ChatGPT, Google Gemini and Microsoft Copilot sell my data?"
    assert _ranked(question, _MICROSOFT)[0].endswith("privacystatement")


def test_nothing_is_lost() -> None:
    assert sorted(_ranked("Anything?", _GOOGLE)) == sorted(_GOOGLE)
