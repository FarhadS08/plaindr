"""Tests for diff computation — known inputs, verify hunks and stats."""

import time

import pytest

from plaindr.pipelines.feature.refiner import clean_markdown
from plaindr.pipelines.inference.differ import (
    DiffHunk,
    DiffLine,
    compute_diff,
    diff_summary_stats,
    diff_to_unified_text,
)
from plaindr.utils.similarity import same_document


class TestComputeDiff:
    def test_identical_content_no_hunks(self):
        content = "# Policy\n\nNo changes."
        hunks = compute_diff(content, content)
        assert hunks == []

    def test_added_lines(self):
        old = "# Policy\n\nOriginal."
        new = "# Policy\n\nOriginal.\n\nNew paragraph added."
        hunks = compute_diff(old, new)

        assert len(hunks) >= 1
        all_lines = [line for h in hunks for line in h.lines]
        added = [dl for dl in all_lines if dl.type == "added"]
        assert len(added) > 0
        assert any("New paragraph" in dl.content for dl in added)

    def test_removed_lines(self):
        old = "# Policy\n\nParagraph one.\n\nParagraph two."
        new = "# Policy\n\nParagraph one."
        hunks = compute_diff(old, new)

        all_lines = [line for h in hunks for line in h.lines]
        removed = [dl for dl in all_lines if dl.type == "removed"]
        assert len(removed) > 0

    def test_modified_lines(self):
        old = "# Policy\n\nRetention period is 30 days."
        new = "# Policy\n\nRetention period is 90 days."
        hunks = compute_diff(old, new)

        all_lines = [line for h in hunks for line in h.lines]
        removed = [dl for dl in all_lines if dl.type == "removed"]
        added = [dl for dl in all_lines if dl.type == "added"]
        assert any("30" in dl.content for dl in removed)
        assert any("90" in dl.content for dl in added)

    def test_empty_old_all_added(self):
        hunks = compute_diff("", "New content.\nLine two.")
        all_lines = [line for h in hunks for line in h.lines]
        added = [dl for dl in all_lines if dl.type == "added"]
        assert len(added) >= 1

    def test_empty_new_all_removed(self):
        hunks = compute_diff("Old content.\nLine two.", "")
        all_lines = [line for h in hunks for line in h.lines]
        removed = [dl for dl in all_lines if dl.type == "removed"]
        assert len(removed) >= 1

    def test_context_lines_present(self):
        old = "Line 1\nLine 2\nLine 3\nLine 4\nLine 5\nLine 6\nLine 7\nLine 8"
        new = "Line 1\nLine 2\nLine 3\nCHANGED\nLine 5\nLine 6\nLine 7\nLine 8"
        hunks = compute_diff(old, new)

        all_lines = [line for h in hunks for line in h.lines]
        context = [dl for dl in all_lines if dl.type == "context"]
        assert len(context) > 0

    def test_hunk_structure(self):
        old = "A\nB\nC"
        new = "A\nX\nC"
        hunks = compute_diff(old, new)

        assert len(hunks) >= 1
        hunk = hunks[0]
        assert isinstance(hunk, DiffHunk)
        assert isinstance(hunk.old_start, int)
        assert isinstance(hunk.new_start, int)
        assert all(isinstance(dl, DiffLine) for dl in hunk.lines)


class TestDiffToUnifiedText:
    def test_roundtrip_produces_valid_text(self):
        old = "# Policy\n\nOld text."
        new = "# Policy\n\nNew text."
        hunks = compute_diff(old, new)
        text = diff_to_unified_text(hunks)

        assert "@@" in text
        assert "+" in text or "-" in text

    def test_empty_hunks_empty_text(self):
        assert diff_to_unified_text([]) == ""


class TestDiffSummaryStats:
    def test_counts_added_and_removed(self):
        old = "A\nB\nC"
        new = "A\nX\nY\nC"
        hunks = compute_diff(old, new)
        stats = diff_summary_stats(hunks)

        assert "lines_added" in stats
        assert "lines_removed" in stats
        assert "hunks" in stats
        assert stats["lines_added"] >= 1
        assert stats["lines_removed"] >= 1
        assert stats["hunks"] >= 1

    def test_no_changes_zero_stats(self):
        stats = diff_summary_stats([])
        assert stats == {
            "lines_added": 0,
            "lines_removed": 0,
            "hunks": 0,
        }

    def test_only_additions(self):
        hunks = compute_diff("", "New line 1.\nNew line 2.")
        stats = diff_summary_stats(hunks)
        assert stats["lines_added"] >= 1
        assert stats["lines_removed"] == 0

    def test_only_removals(self):
        hunks = compute_diff("Old line 1.\nOld line 2.", "")
        stats = diff_summary_stats(hunks)
        assert stats["lines_removed"] >= 1
        assert stats["lines_added"] == 0

    def test_large_diff_stats(self):
        old = "\n".join(f"Line {i}" for i in range(100))
        new = "\n".join(f"Line {i}" for i in range(50, 150))
        hunks = compute_diff(old, new)
        stats = diff_summary_stats(hunks)

        assert stats["lines_added"] > 0
        assert stats["lines_removed"] > 0
        assert stats["hunks"] >= 1


class TestPhantomHunkFilter:
    """Regression tests for phantom hunks observed in production scrapes."""

    def test_monica_colon_space_phantom_dropped(self):
        # Real Monica v2 -> v3 noise: a single space appears after the
        # colon. Semantically identical, must not produce a hunk.
        old = (
            "We believe in earning and keeping your trust.\n"
            "Our mission is straightforward:to provide a privacy-focused tool "
            "that honors your personal and digital boundaries.\n"
            "We thrive on innovation."
        )
        new = (
            "We believe in earning and keeping your trust.\n"
            "Our mission is straightforward: to provide a privacy-focused tool "
            "that honors your personal and digital boundaries.\n"
            "We thrive on innovation."
        )
        assert compute_diff(old, new) == []

    def test_lovable_ok_permutation_phantom_dropped(self):
        # Real Lovable v2 -> v3 noise: button text "OK" concatenated with
        # link text "Manage preferences" in opposite orders across scrapes.
        old = "Some clause.\nOKManage preferences\nNext clause."
        new = "Some clause.\nManage preferencesOK\nNext clause."
        assert compute_diff(old, new) == []

    def test_punctuation_spacing_phantom_dropped(self):
        # Comma/spacing drift — identical once punctuation is stripped.
        old = "We collect data,sharing it with vendors."
        new = "We collect data, sharing it with vendors."
        assert compute_diff(old, new) == []

    def test_real_change_not_dropped(self):
        # Token multisets differ — must survive the filter.
        old = "Retention period is 30 days."
        new = "Retention period is 90 days."
        hunks = compute_diff(old, new)
        assert len(hunks) >= 1

    def test_long_permutation_not_dropped(self):
        # Over the 60-char cap: even if char multisets happen to match,
        # real long-form rewrites must not be dropped.
        old = "a" * 80
        new = "a" * 80 + " b"  # ensure real diff
        hunks = compute_diff(old, new)
        assert len(hunks) >= 1

    def test_pure_addition_not_dropped(self):
        # No removed lines — by definition a real addition, never phantom.
        old = "Existing clause."
        new = "Existing clause.\nNew clause added."
        hunks = compute_diff(old, new)
        assert len(hunks) >= 1

    def test_pure_deletion_not_dropped(self):
        old = "Existing clause.\nOld clause to remove."
        new = "Existing clause."
        hunks = compute_diff(old, new)
        assert len(hunks) >= 1


class TestDocumentLevelMeaningGuard:
    """The document-level guard catches phantom changes the per-hunk filter
    structurally cannot: drift split across separate hunks, and cosmetic
    edits difflib aligns as an unpaired add/delete."""

    def test_cross_hunk_punctuation_drift_dropped(self):
        # A comma removed in one paragraph and added in another produces two
        # separate hunks; each looks "real" in isolation, but the document's
        # meaning is unchanged. Per-hunk filtering misses this; the
        # document-level guard catches it.
        old = "First, clause here.\n\nSecond clause ok.\n\nThird clause done."
        new = "First clause here.\n\nSecond, clause ok.\n\nThird clause done."
        assert compute_diff(old, new) == []

    def test_pure_addition_of_punctuation_line_dropped(self):
        # Drift inserts a standalone rule/punctuation line. The per-hunk
        # filter treats pure additions as real by design — the document-level
        # guard sees the meaning is identical.
        old = "Clause one.\nClause two."
        new = "Clause one.\n\n---\n\nClause two."
        assert compute_diff(old, new) == []

    def test_underscore_emphasis_drift_dropped(self):
        # Markdown emphasis toggling on/off across scrapes. (The old per-hunk
        # normalizer kept underscores as word chars and would have missed
        # this; the shared meaning normalizer strips them.)
        old = "We _may_ share data with vendors."
        new = "We may share data with vendors."
        assert compute_diff(old, new) == []

    def test_whole_document_reformat_dropped(self):
        # Heading level + bullet reformat, identical words.
        old = "# Title\n\nWe collect data. We protect it."
        new = "## Title\n\n- We collect data.\n- We protect it.\n"
        assert compute_diff(old, new) == []

    def test_real_numeric_change_survives(self):
        old = "# Policy\n\nRetention period is 30 days."
        new = "# Policy\n\nRetention period is 90 days."
        assert len(compute_diff(old, new)) >= 1

    def test_real_word_change_survives(self):
        old = "We may share your data with third parties."
        new = "We must share your data with third parties."
        assert len(compute_diff(old, new)) >= 1


POLICY = """# Privacy Policy

Last updated: March 3, 2026

## Retention

We keep your personal data for 30 days after you close your account.

## Sharing

We share usage data with our payment provider and never sell it to anyone."""


def _changed(old: str, new: str) -> tuple[list[str], list[str]]:
    lines = [line for h in compute_diff(old, new) for line in h.lines]
    return (
        [dl.content for dl in lines if dl.type == "removed"],
        [dl.content for dl in lines if dl.type == "added"],
    )


class TestPageFurniture:
    """Cases from the 2026 weekly runs that were reported as policy changes."""

    @pytest.mark.parametrize(
        "furniture",
        [
            "- [Enterprise](https://a.com/enterprise)\n- [Blog](https://a.com/blog)",
            "[Product\\\\\n\\\\\nBuild faster](https://a.com/product)",
            "![Invite friends](https://cdn.a.com/v2/invite.png)",
            "Updated over a month ago",
            "Edited last year",
            "Did this answer your question?\n\nGet started",
            "Accept All\n\nReject All\n\nManage Preferences",
            "By clicking 'Accept,' you consent to cookies that enhance your visit.",
        ],
    )
    def test_is_not_a_change(self, furniture: str) -> None:
        assert compute_diff(POLICY, f"{POLICY}\n\n{furniture}") == []
        assert compute_diff(f"{furniture}\n\n{POLICY}", POLICY) == []

    def test_new_last_updated_date_alone_is_not_a_change(self) -> None:
        assert compute_diff(POLICY, POLICY.replace("March 3", "May 9")) == []

    def test_new_effective_date_is_a_change(self) -> None:
        old = POLICY.replace("Last updated:", "Effective:")
        assert compute_diff(old, old.replace("March 3", "May 9"))

    def test_moved_paragraph_is_not_a_change(self) -> None:
        head, retention, sharing = POLICY.partition("## Retention")
        kept, sharing_heading, shared = sharing.partition("## Sharing")
        moved = f"{head}{sharing_heading}{shared}\n\n{retention}{kept}"
        removed, added = _changed(POLICY, moved)
        assert not [t for t in removed + added if len(t) > 40]

    def test_only_the_real_change_is_shown(self) -> None:
        new = (
            "[Home](https://a.com) [Blog](https://a.com/blog)\n\n"
            + POLICY.replace("30 days", "90 days")
            .replace("## Sharing", "**Sharing**")
            .replace("March 3", "May 9")
        )
        removed, added = _changed(POLICY, new)
        assert removed == [
            "Last updated: March 3, 2026",
            "We keep your personal data for 30 days after you close your account.",
        ]
        assert added == [
            "Last updated: May 9, 2026",
            "We keep your personal data for 90 days after you close your account.",
        ]


class TestRealChangesSurvive:
    @pytest.mark.parametrize(
        "added",
        [
            "Biometric data",
            "- Biometric data",
            "| Free plan | 90 days |",
            "We use cookies to track you across other websites.",
            "See our [arbitration terms](https://a.com/adr), which you must accept.",
            "You can opt out in your account settings.",
        ],
    )
    def test_added_wording(self, added: str) -> None:
        assert _changed(POLICY, f"{POLICY}\n\n{added}") == ([], [added])

    def test_swapped_short_values(self) -> None:
        old = f"{POLICY}\n\nFree plan\n\n30 days\n\nPaid plan\n\n90 days"
        new = f"{POLICY}\n\nFree plan\n\n90 days\n\nPaid plan\n\n30 days"
        assert compute_diff(old, new)

    def test_link_on_a_page_that_is_a_list_of_links(self) -> None:
        """openai.com/policies is an index: there, a link is the content."""
        index = "# Policies\n\n" + "\n".join(
            f"- [Policy number {n}](https://a.com/{n})" for n in range(9)
        )
        new = f"{index}\n- [Biometric data policy](https://a.com/bio)"
        assert compute_diff(index, new)

    def test_markdown_rule_lines_do_not_hide_anything(self) -> None:
        assert _changed("-- old clause one", "-- new clause two") == (
            ["-- old clause one"],
            ["-- new clause two"],
        )


class TestTinyEdits:
    """One character can be nothing, or can be ten times the fee."""

    @pytest.mark.parametrize(
        ("old", "new"),
        [
            ("We may keep it, for 30 days.", "We may keep it for 30 days"),
            ("We keep it for 30 days.", "We  keep it for 30\u00a0days ."),
            ("We don't \"sell\" data.", "We don\u2019t \u201csell\u201d data."),
            ("- Third-party data", "* **Third party** data"),
            ("The limit is $1,000,000.", "The limit is $ 1000000."),
            ("Ages 13 - 17, a 5 % fee", "Ages 13-17, a 5% fee"),
            ("See section 2.1. It applies.", "See section **2.1** It applies."),
            ("We keep it<br>for 30 days.", "We keep it for 30 days."),
            ('Read <a href="/a">the terms</a>.', "Read the terms."),
        ],
    )
    def test_layout_and_punctuation_are_ignored(self, old: str, new: str) -> None:
        assert compute_diff(f"{POLICY}\n\n{old}", f"{POLICY}\n\n{new}") == []

    @pytest.mark.parametrize(
        ("old", "new"),
        [
            ("A fee of 2.5% applies.", "A fee of 25% applies."),
            ("A fee of 2,5% applies.", "A fee of 25% applies."),
            ("A fee of 5% applies.", "A fee of 5 applies."),
            ("We answer in 3-5 days.", "We answer in 35 days."),
            ("We answer in 3 - 5 days.", "We answer in 35 days."),
            ("You pay $10 a month.", "You pay 10 a month."),
            ("Support is there 24/7.", "Support is there 247."),
            ("Not for users <18.", "Not for users >18."),
            ("Not for users < 18.", "Not for users 18."),
            ("Write to <a@x.com> now.", "Write to <b@x.com> now."),
            ("If x < 5 we share, if y > 5 not.", "If x < 5 we sell, if y > 5 not."),
            ("Customer indemnifies Provider.", "Provider indemnifies Customer."),
            ("We keep logs for three months.", "We keep logs for there months."),
            ("<We share\n\nyour data> here", "<We sell\n\nyour data> here"),
        ],
    )
    def test_edits_that_carry_meaning_are_not(self, old: str, new: str) -> None:
        assert _changed(f"{POLICY}\n\n{old}", f"{POLICY}\n\n{new}") != ([], [])


class TestCopiesSavedWithoutSigns:
    """Until December 2026, cleaning deleted every € and é from a saved policy.

    That such a character is back on the page is not a change of the policy.
    """

    @pytest.mark.parametrize(
        ("page", "saved"),
        [
            ("The fee is €10, or £5 a month.", "The fee is 10, or 5 a month."),
            ("The fee is 10 € a month.", "The fee is 10 a month."),
            ("It costs 5 € - 10 € a month.", "It costs 5 - 10 a month."),
            ("Write to José García in Málaga.", "Write to Jos Garca in Mlaga."),
            ("Write to Jose\u0301 in Ma\u0301laga.", "Write to Jose in Malaga."),
            ("Łukasz Østberg is our officer.", "ukasz stberg is our officer."),
        ],
    )
    def test_the_return_of_the_signs_is_not_a_change(
        self, page: str, saved: str
    ) -> None:
        new = clean_markdown(f"{POLICY}\n\n{page}")
        assert page in new
        assert compute_diff(f"{POLICY}\n\n{saved}", new) == []

    @pytest.mark.parametrize(
        ("old", "new"),
        [
            ("You pay $10 a month.", "You pay €10 a month."),
            ("You pay 10 a month.", "You pay €20 a month."),
            ("You pay 10 a month.", "You pay $10 a month."),
            ("You pay €10 a month.", "You pay £10 a month."),
            ("You pay 10 € a month.", "You pay 10 £ a month."),
            ("You pay €10 a month.", "You pay 10 a month."),
            ("Write to Jos.", "Write to José or Ana."),
        ],
    )
    def test_other_changes_are_reported(self, old: str, new: str) -> None:
        assert _changed(f"{POLICY}\n\n{old}", f"{POLICY}\n\n{new}") == ([old], [new])

    def test_a_copy_that_has_signs_is_compared_strictly(self) -> None:
        """It was saved later, so a number without a sign never had one."""
        policy = f"{POLICY}\n\nWrite to José."
        old, new = "You pay 10 a month.", "You pay €10 a month."
        assert _changed(f"{policy}\n\n{old}", f"{policy}\n\n{new}") == ([old], [new])

    def test_only_the_real_change_is_shown(self) -> None:
        saved = f"{POLICY}\n\nYou pay 10 a month.\n\nJos answers in 3 days."
        new = f"{POLICY}\n\nYou pay €10 a month.\n\nJosé answers in 9 days."
        assert _changed(saved, new) == (
            ["Jos answers in 3 days."], ["José answers in 9 days."],
        )


@pytest.mark.parametrize(
    "hostile",
    [
        "[" + "[a](b)" * 40,
        "[" + "[a](b)" * 8000,
        "![" * 25_000,
        "![](" * 12_000,
        "](" * 25_000,
        "[a" + "\\" * 50_000 + "b](c)",
        "yes\nno\n" * 7000,
        "<a b=" * 20_000,
        "<a" + " " * 50_000 + "1",
        "1" + " " * 50_000 + "a",
        "$ " * 25_000,
        "a" + "\u0301\u0327" * 50_000,
        "€ ễ" * 25_000,
    ],
    ids=[
        "nested", "nested-long", "images", "image-urls", "urls", "slashes", "lines",
        "tags", "open-tag", "spaces", "signs",
        "accents", "currencies",
    ],
)
def test_a_hostile_page_cannot_freeze_the_server(hostile: str) -> None:
    """Anyone can submit a page, and each of these took seconds to forever."""
    start = time.perf_counter()
    compute_diff(hostile, f"{hostile[:-1]} and some other words")
    same_document(hostile, hostile[:-1])
    assert time.perf_counter() - start < 2
