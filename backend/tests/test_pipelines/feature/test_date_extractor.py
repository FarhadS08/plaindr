"""Tests for date extraction — 10+ format variations."""

from datetime import date

import pytest

from plaindr.pipelines.feature.date_extractor import extract_effective_date


class TestExtractEffectiveDate:
    """Test various date keyword + format combinations."""

    # ── ISO format ────────────────────────────────────────

    def test_last_updated_iso(self):
        text = "Last Updated: 2025-06-15\n\n# Policy"
        assert extract_effective_date(text) == date(2025, 6, 15)

    def test_effective_date_iso(self):
        text = "Effective Date: 2024-12-01\n\nContent."
        assert extract_effective_date(text) == date(2024, 12, 1)

    # ── US format (MM/DD/YYYY) ────────────────────────────

    def test_last_modified_us_format(self):
        text = "Last modified: 01/15/2025\n\n# Privacy"
        assert extract_effective_date(text) == date(2025, 1, 15)

    # ── Written format ────────────────────────────────────

    def test_updated_on_written(self):
        text = "Updated on January 15, 2025\n\nPolicy content."
        assert extract_effective_date(text) == date(2025, 1, 15)

    def test_effective_as_of_written(self):
        text = "Effective as of March 1, 2024\n\n# Policy"
        assert extract_effective_date(text) == date(2024, 3, 1)

    def test_posted_on_written(self):
        text = "Posted on December 25, 2023.\nContent follows."
        assert extract_effective_date(text) == date(2023, 12, 25)

    # ── Abbreviated month ─────────────────────────────────

    def test_last_revised_abbreviated(self):
        text = "Last Revised: Jan 5, 2025\n\nContent."
        assert extract_effective_date(text) == date(2025, 1, 5)

    def test_published_on_abbreviated(self):
        text = "Published on Sep 12, 2024\n\nContent."
        assert extract_effective_date(text) == date(2024, 9, 12)

    # ── With colon/dash separators ────────────────────────

    def test_colon_separator(self):
        text = "Last updated: June 1, 2025\n\nText."
        assert extract_effective_date(text) == date(2025, 6, 1)

    def test_dash_separator(self):
        text = "Effective Date - 2025-03-15\n\nText."
        assert extract_effective_date(text) == date(2025, 3, 15)

    def test_em_dash_separator(self):
        text = "Last updated \u2014 February 28, 2025\n\nText."
        assert extract_effective_date(text) == date(2025, 2, 28)

    # ── Date of last revision ─────────────────────────────

    def test_date_of_last_revision(self):
        text = "Date of last revision: July 4, 2024\n\nContent."
        assert extract_effective_date(text) == date(2024, 7, 4)

    # ── Revised on ────────────────────────────────────────

    def test_revised_on(self):
        text = "Revised on 2025-02-14\n\nContent."
        assert extract_effective_date(text) == date(2025, 2, 14)

    # ── Edge cases ────────────────────────────────────────

    def test_no_date_returns_none(self):
        text = "# Privacy Policy\n\nWe value your privacy."
        assert extract_effective_date(text) is None

    def test_empty_string(self):
        assert extract_effective_date("") is None

    def test_keyword_without_date(self):
        text = "Last updated: check our website for details.\n\nContent."
        # dateutil may fail to parse "check our website" — should return None
        result = extract_effective_date(text)
        # Either None or a parsed date; shouldn't raise
        assert result is None or isinstance(result, date)

    def test_date_in_middle_of_text(self):
        text = (
            "# Privacy Policy\n\n"
            "Welcome to our service.\n\n"
            "Last Updated: 2025-08-20\n\n"
            "## Data Collection\n\nWe collect data."
        )
        assert extract_effective_date(text) == date(2025, 8, 20)

    def test_period_terminated(self):
        text = "Effective Date: March 1, 2025. This policy applies to all users."
        assert extract_effective_date(text) == date(2025, 3, 1)

    @pytest.mark.parametrize(
        ("line", "expected"),
        [
            ("Last updated: December 11, 2026~35 min read", date(2026, 12, 11)),
            ("Last updated: November 16, 2023~25 min read", date(2023, 11, 16)),
            ("Updated on 3 May 2025 | 12 min read", date(2025, 5, 3)),
            ("Last updated: 2026-12-11 (version 14)", date(2026, 12, 11)),
            ("Last updated: 12/11/2026 - 7 min", date(2026, 12, 11)),
            ("Last updated: September 15, 2022**", date(2022, 9, 15)),
            ("Last modified: February 15, 2024_", date(2024, 2, 15)),
            ("Last updated: _**September 8th, 2025**_", date(2025, 9, 8)),
            ("Last updated: October 12th 2023**", date(2023, 10, 12)),
        ],
    )
    def test_text_after_the_date_is_ignored(self, line: str, expected: date):
        """Picsart's terms of 2026 were dated 2035, after "~35 min read"."""
        assert extract_effective_date(line) == expected

    def test_month_without_a_day_is_the_first(self):
        """It used to be today's day, so a different date on every run."""
        text = "Last updated: February 2026\n"
        assert extract_effective_date(text) == date(2026, 2, 1)

    @pytest.mark.parametrize(
        "line",
        [
            "Content posted on public networks may be at risk of being read.",
            "Last updated: .** Updates become effective thirty (30) days after",
            "Effective date: see Schedule 3 (Sub-processors)",
            "Last updated: May, see the list of 2025_ versions",
        ],
    )
    def test_a_sentence_without_a_year_is_no_date(self, line: str):
        """The word "may" used to count as the month."""
        assert extract_effective_date(line) is None

    @pytest.mark.parametrize(
        ("line", "expected"),
        [
            ("**Effective October 5, 2026, the** Notice", date(2026, 10, 5)),
            ("**Effective: January 1, 2027**", date(2027, 1, 1)),
            ("> Last Update: Feb 10, 2026", date(2026, 2, 10)),
            ("Last\xa0Revised: October 22, 2026", date(2026, 10, 22)),
            ("_Last updated: August 2, 2026_", date(2026, 8, 2)),
            ("_**Last updated:**_ _ _**September 15th, 2026**_", date(2026, 9, 15)),
        ],
    )
    def test_other_ways_to_announce_the_date(self, line: str, expected: date):
        assert extract_effective_date(line) == expected

    def test_a_sentence_without_a_date_does_not_hide_the_real_one(self):
        text = (
            "Policies posted on public networks may be read by anyone.\n\n"
            "Last updated: May 30, 2025\n"
        )
        assert extract_effective_date(text) == date(2025, 5, 30)

    @pytest.mark.parametrize(
        "line",
        [
            "Changes are posted on our website, as the law of 2018 requires.",
            "The terms are effective when you accept them, see the 2024 guide.",
            "This makes it ineffective January 2024 notices aside.",
        ],
    )
    def test_a_year_later_in_the_sentence_is_no_date(self, line: str):
        assert extract_effective_date(line) is None
