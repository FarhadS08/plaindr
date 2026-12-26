"""Telling an updated policy from a different page."""

import pytest

from plaindr.utils.similarity import same_document

TERMS = "\n\n".join(
    f"## {n}. Section\n\nYou agree to rule number {n} of these terms, and we may "
    f"change rule {n} after giving you {n * 7} days of written notice by email."
    for n in range(1, 13)
)
HOME = (
    "# Bringing technology to life\n\n[Sign up](https://a.com/sign-up)\n\n"
    "Powering the best enterprises, creators and developers with voices that "
    "sound human.\n\nStart for free today, no credit card needed."
)


def test_an_updated_policy_is_the_same_document() -> None:
    updated = TERMS.replace("written notice by email", "notice in the app") + "\n\nNew."
    assert same_document(TERMS, updated)


def test_the_homepage_is_not() -> None:
    assert not same_document(TERMS, HOME)


def test_menus_around_the_text_do_not_matter() -> None:
    menu = "\n".join(
        f"- [Product {n}](https://a.com/{n}) Try it now" for n in range(200)
    )
    assert same_document(f"{menu}\n\n{TERMS}", TERMS)


def test_a_copy_saved_without_its_accents_is_the_same_document() -> None:
    """All were, until December 2026, and people submit pages in any language."""
    page = " ".join(
        f"La protección número {n} dará garantías aún más sólidas."
        for n in range(30)
    )
    saved = page.encode("ascii", "ignore").decode()
    assert same_document(saved, page)


@pytest.mark.parametrize(("a", "b"), [("", ""), (TERMS, ""), ("", TERMS)])
def test_nothing_matches_an_empty_page(a: str, b: str) -> None:
    assert not same_document(a, b)
