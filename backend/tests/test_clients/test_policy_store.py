"""Tests for the in-memory PolicyStore backed by Supabase Storage."""

import logging
from datetime import date, datetime
from unittest.mock import MagicMock
from uuid import UUID

import pytest
import yaml

from plaindr.clients.policy_store import PolicyStore
from plaindr.models.company import CompanyDocument
from plaindr.models.policy import PolicyDocument
from plaindr.utils.hashing import md5_hash

# ── Test data ───────────────────────────────────────────

COMPANY_A_ID = UUID("aaaaaaaa-0000-0000-0000-000000000001")
COMPANY_B_ID = UUID("bbbbbbbb-0000-0000-0000-000000000002")

_CONTENT_A = (
    "# Privacy Policy\n\n"
    "Acme Corp respects your privacy. We collect minimal data and never "
    "share your information with third parties without your explicit consent."
)
_CONTENT_B = (
    "# Terms of Service\n\n"
    "By using Globex services you agree to the following terms and conditions. "
    "Your use of the service constitutes acceptance of these terms."
)

COMPANIES_YAML = yaml.dump(
    [
        {
            "id": str(COMPANY_A_ID),
            "name": "Acme Corp",
            "slug": "acme-corp",
            "category": "coding",
            "main_url": "https://acme.example.com",
            "aliases": ["acme"],
        },
        {
            "id": str(COMPANY_B_ID),
            "name": "Globex",
            "slug": "globex",
            "category": "analytics",
            "main_url": "https://globex.example.com",
            "aliases": ["globex corporation"],
        },
    ],
    default_flow_style=False,
)


def _build_policy_md(
    source_url: str,
    company: str,
    company_id: UUID,
    policy_type: str,
    content: str,
    title: str = "Policy",
    version: int = 1,
) -> str:
    content_hash = md5_hash(content)
    fm = yaml.dump(
        {
            "source_url": source_url,
            "company": company,
            "company_id": str(company_id),
            "policy_type": policy_type,
            "title": title,
            "effective_date": "2025-01-15",
            "scraped_at": "2025-01-15T12:00:00",
            "content_hash": content_hash,
            "version": version,
            "summary": f"Summary of {title}",
        },
        default_flow_style=False,
    )
    return f"---\n{fm}---\n\n{content}"


POLICY_A_MD = _build_policy_md(
    source_url="https://acme.example.com/privacy",
    company="Acme Corp",
    company_id=COMPANY_A_ID,
    policy_type="privacy",
    content=_CONTENT_A,
    title="Acme Privacy Policy",
)

POLICY_B_MD = _build_policy_md(
    source_url="https://globex.example.com/terms",
    company="Globex",
    company_id=COMPANY_B_ID,
    policy_type="tos",
    content=_CONTENT_B,
    title="Globex Terms of Service",
)


# ── Fixtures ────────────────────────────────────────────


@pytest.fixture
def mock_storage() -> MagicMock:
    """Mock SupabaseStorageClient that returns test data."""
    storage = MagicMock()

    # download_text returns companies.yaml or policy .md
    def _download_text(bucket: str, path: str) -> str:
        if path == "companies.yaml":
            return COMPANIES_YAML
        raise FileNotFoundError(path)

    storage.download_text.side_effect = _download_text

    # download_all_policies returns the .md files
    storage.download_all_policies.return_value = {
        "acme-corp/privacy-policy.md": POLICY_A_MD,
        "globex/terms-of-service.md": POLICY_B_MD,
    }

    # list_files returns empty for diffs
    storage.list_files.return_value = []

    return storage


@pytest.fixture
def mock_settings() -> MagicMock:
    settings = MagicMock()
    settings.policies_bucket = "policies"
    settings.archive_bucket = "policies-archive"
    return settings


@pytest.fixture
def store(mock_storage: MagicMock, mock_settings: MagicMock) -> PolicyStore:
    s = PolicyStore(mock_storage, mock_settings)
    s.load()
    return s


# ── Company tests ───────────────────────────────────────


class TestCompanyLoading:
    def test_loads_all_companies(self, store: PolicyStore) -> None:
        assert store.count_companies() == 2

    def test_get_company_by_id(self, store: PolicyStore) -> None:
        c = store.get_company(COMPANY_A_ID)
        assert c is not None
        assert c.name == "Acme Corp"

    def test_get_company_by_name_exact(self, store: PolicyStore) -> None:
        c = store.get_company_by_name("Acme Corp")
        assert c is not None
        assert c.id == COMPANY_A_ID

    def test_get_company_by_name_case_insensitive(
        self, store: PolicyStore
    ) -> None:
        c = store.get_company_by_name("acme corp")
        assert c is not None
        assert c.id == COMPANY_A_ID

    def test_get_company_by_alias(self, store: PolicyStore) -> None:
        c = store.get_company_by_name("acme")
        assert c is not None
        assert c.id == COMPANY_A_ID

    def test_get_company_not_found(self, store: PolicyStore) -> None:
        assert store.get_company_by_name("nonexistent") is None

    def test_get_company_empty_string(self, store: PolicyStore) -> None:
        assert store.get_company_by_name("") is None


# ── Policy tests ────────────────────────────────────────


class TestPolicyLoading:
    def test_loads_all_policies(self, store: PolicyStore) -> None:
        assert store.count_policies() == 2

    def test_get_policy_by_source_url(self, store: PolicyStore) -> None:
        p = store.get_policy_by_source_url(
            "https://acme.example.com/privacy"
        )
        assert p is not None
        assert p.policy_type == "privacy"
        assert "Acme Corp" in p.content

    def test_get_policy_by_md5id(self, store: PolicyStore) -> None:
        expected_id = md5_hash(_CONTENT_A)
        p = store.get_policy(expected_id)
        assert p is not None
        assert str(p.source_url) == "https://acme.example.com/privacy"

    def test_get_policies_by_company(self, store: PolicyStore) -> None:
        policies = store.get_policies_by_company(COMPANY_A_ID)
        assert len(policies) == 1
        assert policies[0].policy_type == "privacy"

    def test_list_policies_with_content(self, store: PolicyStore) -> None:
        policies = store.list_policies(exclude_content=False)
        assert len(policies) == 2
        assert all(len(p.content) > 50 for p in policies)

    def test_list_policies_without_content(self, store: PolicyStore) -> None:
        policies = store.list_policies(exclude_content=True)
        assert len(policies) == 2
        assert all("[content excluded" in p.content for p in policies)


# ── Query Selection tests ───────────────────────────────


class TestLoadingKeepsWhatWasSaved:
    def test_a_clause_near_the_end_survives_every_load(
        self, mock_storage: MagicMock, mock_settings: MagicMock,
    ) -> None:
        """Trimming the page edges again on load reached into the policy."""
        links = " ".join(f"[Guide {i}](https://a.example/{i})" for i in range(3))
        content = f"{_CONTENT_A}\n\n{links}\n\nThe guides above are part of it."
        mock_storage.download_all_policies.return_value = {
            "acme-corp/privacy.md": _build_policy_md(
                "https://acme.example.com/privacy", "Acme Corp", COMPANY_A_ID,
                "privacy", content,
            ),
        }
        store = PolicyStore(mock_storage, mock_settings)
        store.load()
        assert store.list_policies()[0].content == content

    @pytest.mark.parametrize("newest_first", [True, False])
    def test_the_newest_copy_wins_when_a_policy_is_stored_twice(
        self, mock_storage: MagicMock, mock_settings: MagicMock, newest_first: bool,
    ) -> None:
        """Downloads finish in any order, so the order must not decide."""
        url = "https://acme.example.com/terms"
        files = [
            (f"acme-corp/{name}.md", _build_policy_md(
                url, "Acme Corp", COMPANY_A_ID, "tos", f"{_CONTENT_A} {name}",
                version=version,
            ))
            for name, version in (("terms", 3), ("tos-terms", 1))
        ]
        mock_storage.download_all_policies.return_value = dict(
            files if newest_first else reversed(files)
        )
        store = PolicyStore(mock_storage, mock_settings)
        store.load()
        policy = store.get_policy_by_source_url(url)
        assert policy is not None
        assert (policy.version, policy.storage_path) == (3, "acme-corp/terms.md")
        assert store.get_policies_by_company(COMPANY_A_ID) == [policy]

    def test_the_file_name_is_not_part_of_the_public_data(
        self, store: PolicyStore,
    ) -> None:
        assert "storage_path" not in store.list_policies()[0].model_dump()


class TestDiffLoading:
    def test_skipped_diff_is_logged_with_the_reason(
        self,
        mock_storage: MagicMock,
        store: PolicyStore,
        caplog: pytest.LogCaptureFixture,
    ) -> None:
        mock_storage.list_files.return_value = [{"name": "acme/v1-to-v2.json"}]
        # The mocked storage only knows companies.yaml.
        with caplog.at_level(logging.WARNING):
            store.reload()
        assert store.get_recent_diffs() == []
        skipped = [m for m in caplog.messages if "acme/v1-to-v2.json" in m]
        assert len(skipped) == 1
        assert "FileNotFoundError: acme/v1-to-v2.json" in skipped[0]


class TestSelectPolicies:
    def test_company_filter(self, store: PolicyStore) -> None:
        results = store.select_policies(
            "privacy policy", company_filter="Acme Corp"
        )
        assert len(results) == 1
        assert results[0].policy_type == "privacy"

    def test_company_detected_in_question(
        self, store: PolicyStore
    ) -> None:
        results = store.select_policies(
            "What does Acme Corp's privacy policy say about data?"
        )
        assert len(results) >= 1
        assert all(
            p.author_id == COMPANY_A_ID for p in results
        )

    def test_comparison_query_multiple_companies(
        self, store: PolicyStore
    ) -> None:
        results = store.select_policies(
            "Compare Acme Corp and Globex policies"
        )
        company_ids = {p.author_id for p in results}
        assert COMPANY_A_ID in company_ids
        assert COMPANY_B_ID in company_ids

    def test_policy_type_filter_without_company_is_empty(
        self, store: PolicyStore
    ) -> None:
        """Type filter alone no longer triggers deterministic selection —
        the LLM planner owns that path to avoid random grab-bag results.
        """
        results = store.select_policies(
            "terms of service", policy_type_filter="tos"
        )
        assert results == []

    def test_company_plus_type_filters_to_type(
        self, store: PolicyStore
    ) -> None:
        results = store.select_policies(
            "Acme Corp terms", policy_type_filter="tos"
        )
        # Acme has a privacy policy but no tos in the fixture — falls
        # back to the company's other policies rather than returning []
        assert all(p.author_id == COMPANY_A_ID for p in results)

    def test_general_query_without_company_is_empty(
        self, store: PolicyStore
    ) -> None:
        """Open-ended questions with no company mention return [] so
        the retriever knows to invoke the LLM planner."""
        assert store.select_policies("policy summary") == []
        assert store.select_policies("data privacy practices") == []

    def test_multi_company_results_interleave(
        self, store: PolicyStore
    ) -> None:
        """Regression: when both companies are detected, the first few
        entries must span both — not fill up one bucket before the
        other. This caused the Claude/ChatGPT comparison to return
        only ChatGPT sources and miss Anthropic entirely.
        """
        def _mk(company_id: UUID, idx: int, ptype: str) -> PolicyDocument:
            content = ("x" * 200) + f" policy {idx}"
            return PolicyDocument(
                id=md5_hash(f"{company_id}-{idx}"),
                author_id=company_id,
                title=f"Doc {idx}",
                policy_type=ptype,
                source_url=f"https://example.com/{company_id}/{idx}",
                content=content,
                summary="Summary line",
            )

        for i in range(5):
            store.register_policy(_mk(COMPANY_A_ID, i, "privacy"))
            store.register_policy(_mk(COMPANY_B_ID, i, "privacy"))

        results = store.select_policies(
            "Compare Acme Corp and Globex privacy policies"
        )
        # First 4 must include both companies — not one bucket in a row.
        first_four = {p.author_id for p in results[:4]}
        assert COMPANY_A_ID in first_four
        assert COMPANY_B_ID in first_four


class TestPolicyTypeInAQuestion:
    @pytest.fixture
    def acme(self, mock_storage: MagicMock, mock_settings: MagicMock) -> PolicyStore:
        """Acme Corp with one policy of each type."""
        mock_storage.download_all_policies.return_value = {
            f"{kind}.md": _build_policy_md(
                f"https://acme.example.com/{kind}", "Acme Corp", COMPANY_A_ID,
                kind, f"{_CONTENT_A} {kind}",
            )
            for kind in ("privacy", "tos", "security")
        }
        store = PolicyStore(mock_storage, mock_settings)
        store.load()
        return store

    @pytest.mark.parametrize(("question", "first"), [
        ("What does Acme Corp do with my photos?", "privacy"),
        ("What do Acme Corp's ToS say?", "tos"),
        ("Who owns my photos under the TOS of Acme Corp?", "tos"),
        ("Which services does Acme Corp offer?", "tos"),
        ("Is my data encrypted at Acme Corp?", "security"),
        ("What happens after a data breach at Acme Corp?", "security"),
        ("Do the terms of Acme Corp let them train on my data?", "tos"),
    ])
    def test_the_type_decides_the_order_but_hides_nothing(
        self, acme: PolicyStore, question: str, first: str,
    ) -> None:
        """"data" used to leave only the privacy policy to answer from."""
        types = [p.policy_type for p in acme.select_policies(question)]
        assert types[0] == first
        assert set(types) == {"privacy", "tos", "security"}

    def test_a_chosen_type_is_strict(self, acme: PolicyStore) -> None:
        found = acme.select_policies(
            "Is my data encrypted at Acme Corp?", policy_type_filter="tos"
        )
        assert [p.policy_type for p in found] == ["tos"]


class TestMorePoliciesThanFit:
    def test_each_company_brings_its_best_ones(self, store: PolicyStore) -> None:
        """The answer reads eight documents, so both sides need the right four."""
        for company_id in (COMPANY_A_ID, COMPANY_B_ID):
            for topic in [f"a-topic-{i}" for i in range(20)] + ["z-cookies"]:
                url = f"https://example.com/{company_id}/{topic}"
                store.register_policy(
                    PolicyDocument(
                        id=md5_hash(url),
                        author_id=company_id,
                        title="Policy",
                        policy_type="privacy",
                        source_url=url,
                        content="x" * 60,
                    )
                )
        found = store.select_policies("How do Acme Corp and Globex use cookies?")
        assert [p.author_id for p in found[:8]].count(COMPANY_A_ID) == 4
        assert all("z-cookies" in str(p.source_url) for p in found[:2])


# ── Recognising companies in a question ────────────────


# Real names, chosen because part of the name is an everyday word or because
# a common word looks similar.
_KNOWN = {
    "Adobe Express": "",
    "Anthropic (platform)": "https://www.anthropic.com/",
    "Box AI": "https://www.box.com/ai",
    "Canva": "https://canva.com/",
    "Character.AI": "https://character.ai/",
    "ChatGPT": "https://chatgpt.com/",
    "Claude": "https://claude.ai/",
    "Consensus": "https://consensus.app/",
    "Copy.ai": "https://copy.ai/",
    "DeepSeek": "https://deepseek.com/",
    "ElevenLabs": "https://elevenlabs.io/",
    "GitHub Copilot": "https://github.com/features/copilot",
    "Google Gemini": "https://gemini.google.com/",
    "Google Workspace AI": "https://workspace.google.com/",
    "Grammarly": "https://grammarly.com/",
    "Imagine by Meta": "",
    "Jasper": "https://jasper.ai/",
    "LINER (GetLiner)": "https://getliner.com/",
    "Mem.ai": "https://get.mem.ai/",
    "Microsoft Copilot": "https://copilot.microsoft.com/",
    "Midjourney": "https://midjourney.com/",
    "Miro AI": "",
    "NotebookLM": "https://notebooklm.google.com/",
    "OpusClip": "https://www.opus.pro/",
    "Otter.ai": "https://otter.ai/",
    "Perplexity AI": "https://perplexity.ai/",
    "Quizlet": "https://www.quizlet.com/",
    "Remove.bg": "https://remove.bg/",
    "Runway": "https://runwayml.com/",
    "Together AI": "https://www.together.ai/",
    "You.com": "https://you.com/",
}
_ALIASES = {
    "Claude": ["Anthropic"],
    "ChatGPT": ["OpenAI", "GPT"],
    "GitHub Copilot": ["GitHub"],
    "Google Gemini": ["Google", "Gemini", "Bard"],
    "Imagine by Meta": ["Meta", "Meta AI"],
    "Microsoft Copilot": ["Microsoft", "Copilot", "MS Copilot"],
    "Together AI": ["Together"],
}


class TestCompaniesInAQuestion:
    @pytest.fixture
    def aliases(self) -> dict[str, list[str]]:
        return _ALIASES

    @pytest.fixture
    def named(
        self,
        mock_storage: MagicMock,
        mock_settings: MagicMock,
        aliases: dict[str, list[str]],
    ) -> PolicyStore:
        """A store with one privacy policy for each company above."""
        ids = {name: UUID(int=i) for i, name in enumerate(_KNOWN, 1)}
        mock_storage.download_text.side_effect = None
        mock_storage.download_text.return_value = yaml.dump(
            [
                {
                    "id": str(ids[name]),
                    "name": name,
                    "category": "ai",
                    "main_url": url or None,
                    "aliases": aliases.get(name, []),
                }
                for name, url in _KNOWN.items()
            ]
        )
        mock_storage.download_all_policies.return_value = {
            f"{i}.md": _build_policy_md(
                f"https://policies.example.com/{i}", name, ids[name], "privacy",
                f"{_CONTENT_A} {name}",
            )
            for i, name in enumerate(_KNOWN)
        }
        store = PolicyStore(mock_storage, mock_settings)
        store.load()
        return store

    @staticmethod
    def _companies(store: PolicyStore, question: str) -> set[str | None]:
        return {
            store.get_company_name(p.author_id)
            for p in store.select_policies(question)
        }

    @pytest.mark.parametrize("question", [
        "Which AI tools let you opt out of training?",
        "How do I get my data deleted?",
        "How Do I Get My Data Deleted?",
        "You said chats are deleted. Get me the details. Copy the clause.",
        "Can I remove the background from pictures of people?",
        "How do AI tools work together in a company?",
        "Which tools offer a workspace for teams?",
        "Can I create a character based on a real person?",
        "Is there a check box to opt out?",
        "Imagine I delete my account, what happens?",
        "Who can see what I type?",
        "How do I stay in line with GDPR?",
        "Is it bad to upload my passport?",
        "Can I generate Harry Potter images?",
        "Does the tool check my grammar?",
        "Can I share my notebook?",
        "Can I print AI art on canvas?",
        "Does the board of directors see my data?",
        "What does the “Copy” button store?",
        "PLEASE DO NOT COPY MY DATA",
        "Can I REMOVE my chats?",
        "Copy privacy policy text into my own site?",
    ])
    def test_everyday_words_are_not_companies(
        self, named: PolicyStore, question: str,
    ) -> None:
        assert self._companies(named, question) == set()

    @pytest.mark.parametrize(("question", "company"), [
        ("How do I get my data deleted from ChatGPT?", "ChatGPT"),
        ("Can I remove my data from Claude?", "Claude"),
        ("Who owns the copy I generate with Jasper?", "Jasper"),
        ("Who owns the copy, Jasper or me?", "Jasper"),
        ("Can I open ChatGPT and copy my chats?", "ChatGPT"),
        ("If I leave Claude and remove my account, what is kept?", "Claude"),
        ("Does ChatGPT, you know, sell data?", "ChatGPT"),
    ])
    def test_only_the_named_company_is_found(
        self, named: PolicyStore, question: str, company: str,
    ) -> None:
        assert self._companies(named, question) == {company}

    def test_a_name_is_found_after_a_word_that_contains_it(
        self, named: PolicyStore,
    ) -> None:
        question = "What metadata do Meta and Claude collect?"
        assert self._companies(named, question) == {"Imagine by Meta", "Claude"}

    @pytest.mark.parametrize(("question", "companies"), [
        ("What does you.com log?", {"You.com"}),
        ("Does copy ai own my text?", {"Copy.ai"}),
        ("Does box.com scan files?", {"Box AI"}),
        ("Is together.ai compliant?", {"Together AI"}),
        ("Is Box safe?", {"Box AI"}),
        ("What does Together do with my data?", {"Together AI"}),
        ("Compare Character AI and Canva", {"Character.AI", "Canva"}),
        ("Is Consensus private?", {"Consensus"}),
        ("Box privacy policy", {"Box AI"}),
        ("Together terms of service", {"Together AI"}),
        ("Is BOX safe?", {"Box AI"}),
        ('Does "Box" keep files?', {"Box AI"}),
        ("Does (Box) keep files?", {"Box AI"}),
    ])
    def test_a_company_named_after_an_everyday_word_is_found(
        self, named: PolicyStore, question: str, companies: set[str],
    ) -> None:
        assert self._companies(named, question) == companies

    @pytest.mark.parametrize("question", [
        "Compare box and canva",
        "Compare box & canva",
        "compare canva with box on data use",
        "Compare ChatGPT, Claude and box",
        "Compare ChatGPT and together",
        "compare box and grammerly",
        "Compare the box with canva",
        "How does box compare to canva?",
        "How does canva compare with character?",
        "What is the difference between canva and box?",
        "Box vs Canva: who trains on my files?",
        "canva vs. box",
        "canva/box",
        "Copy vs Jasper",
        "Is canva safer than box?",
        "How is box different from canva?",
        "Is box as strict as canva about training?",
        "Should we use canva instead of box for client files?",
        "How does canva stack up against box?",
        "box v canva",
        "Is box safer than canva?",
        "Is character stricter than replika?",
        "Do canva and box sell data?",
        "Which is stricter on data, box or canva?",
        "Does canva or box keep files longer?",
        "Which is stricter, copy or jasper?",
        "Compare box, canva and claude",
        "Who writes better: ChatGPT vs copy editors?",
        "Compare Opus and Canva",
    ])
    def test_an_unclear_comparison_is_left_to_the_planner(
        self, named: PolicyStore, question: str,
    ) -> None:
        """Answering from the clear name alone would drop the other side."""
        assert self._companies(named, question) == set()

    def test_a_comparison_of_clearly_written_names_needs_no_planner(
        self, named: PolicyStore,
    ) -> None:
        question = "Is Canva safer than Box?"
        assert self._companies(named, question) == {"Box AI", "Canva"}

    def test_you_in_a_comparison_is_not_a_company(self, named: PolicyStore) -> None:
        question = "Compare Claude and ChatGPT on how they use the data you enter"
        assert self._companies(named, question) == {"Claude", "ChatGPT"}

    def test_together_is_not_a_company_in_a_question_about_two_others(
        self, named: PolicyStore,
    ) -> None:
        question = "Do Claude and ChatGPT share data together and with whom?"
        assert self._companies(named, question) == {"Claude", "ChatGPT"}

    @pytest.mark.parametrize("aliases", [_ALIASES, {}], ids=["aliases", "no aliases"])
    @pytest.mark.parametrize(("question", "companies"), [
        ("Does GitHub Copilot train on my code?", {"GitHub Copilot"}),
        ("Does GitHub's Copilot train on my code?", {"GitHub Copilot"}),
        ("Does Microsoft Copilot read my files?", {"Microsoft Copilot"}),
        ("Does Copilot read my files?", {"Microsoft Copilot"}),
        ("Compare GitHub Copilot and Microsoft Copilot",
         {"GitHub Copilot", "Microsoft Copilot"}),
        ("Compare GitHub Copilot with Copilot",
         {"GitHub Copilot", "Microsoft Copilot"}),
        ("Compare Microsoft and GitHub Copilot",
         {"GitHub Copilot", "Microsoft Copilot"}),
        ("Does Claude Opus train on my chats?", {"Claude"}),
        ("Does Claude 4.5 Opus train on my chats?", {"Claude"}),
        ("Who owns clips made with OpusClip?", {"OpusClip"}),
        ("Who owns clips made with Opus Clip?", {"OpusClip"}),
        ("What does opus.pro log?", {"OpusClip"}),
        ("Compare Claude Opus and Opus Clip", {"Claude", "OpusClip"}),
        ("Compare Claude Opus and ChatGPT", {"Claude", "ChatGPT"}),
    ])
    def test_a_shared_word_does_not_add_another_company(
        self, named: PolicyStore, question: str, companies: set[str],
    ) -> None:
        assert self._companies(named, question) == companies

    @pytest.mark.parametrize("question", [
        "What does Anthropic's acceptable use policy say?",
        "What does anthropic.com log?",
    ])
    def test_a_name_that_two_entries_share_finds_both(
        self, named: PolicyStore, question: str,
    ) -> None:
        """Anthropic's own policies are not in Claude's entry."""
        assert self._companies(named, question) == {"Claude", "Anthropic (platform)"}

    @pytest.mark.parametrize(("question", "company"), [
        ("Does chatgtp train on my chats?", "ChatGPT"),
        ("Is midjurney allowed to sell my images?", "Midjourney"),
        ("What is Gramarly's privacy policy?", "Grammarly"),
        ("Does Eleven Labs keep my voice?", "ElevenLabs"),
        ("Is notebook lm private?", "NotebookLM"),
        ("Who owns videos made with Runway ML?", "Runway"),
        ("Does Perplexty share my searches?", "Perplexity AI"),
        ("Is deep seek safe for work?", "DeepSeek"),
        ("Is Mem safe?", "Mem.ai"),
        ("Is Miro safe?", "Miro AI"),
        ("What does Adobe do with my files?", "Adobe Express"),
    ])
    def test_typos_and_short_names_are_found(
        self, named: PolicyStore, question: str, company: str,
    ) -> None:
        assert self._companies(named, question) == {company}


# ── Frontmatter parsing tests ──────────────────────────


class TestFrontmatterParsing:
    def test_parses_effective_date(self, store: PolicyStore) -> None:
        p = store.get_policy_by_source_url(
            "https://acme.example.com/privacy"
        )
        assert p is not None
        assert p.effective_date == date(2025, 1, 15)

    def test_parses_scraped_at(self, store: PolicyStore) -> None:
        p = store.get_policy_by_source_url(
            "https://acme.example.com/privacy"
        )
        assert p is not None
        assert isinstance(p.scraped_at, datetime)

    def test_parses_version(self, store: PolicyStore) -> None:
        p = store.get_policy_by_source_url(
            "https://acme.example.com/privacy"
        )
        assert p is not None
        assert p.version == 1

    def test_skips_file_with_missing_frontmatter(
        self, mock_storage: MagicMock, mock_settings: MagicMock
    ) -> None:
        mock_storage.download_all_policies.return_value = {
            "bad/policy.md": "No frontmatter here, just content " * 5,
        }
        s = PolicyStore(mock_storage, mock_settings)
        s.load()
        assert s.count_policies() == 0

    def test_skips_file_with_short_content(
        self, mock_storage: MagicMock, mock_settings: MagicMock
    ) -> None:
        short_md = _build_policy_md(
            source_url="https://example.com/short",
            company="Test",
            company_id=COMPANY_A_ID,
            policy_type="general",
            content="Too short",
            title="Short",
        )
        mock_storage.download_all_policies.return_value = {
            "test/short.md": short_md,
        }
        s = PolicyStore(mock_storage, mock_settings)
        s.load()
        assert s.count_policies() == 0


# ── Reload tests ────────────────────────────────────────


class TestReload:
    def test_reload_refreshes_cache(
        self, store: PolicyStore, mock_storage: MagicMock
    ) -> None:
        assert store.count_policies() == 2

        # Change what storage returns
        mock_storage.download_all_policies.return_value = {
            "acme-corp/privacy-policy.md": POLICY_A_MD,
        }
        store.reload()
        assert store.count_policies() == 1


# ── find_canonical_by_url tests ─────────────────────────


class TestFindCanonicalByUrl:
    def test_exact_match(self, store: PolicyStore) -> None:
        p = store.find_canonical_by_url("https://acme.example.com/privacy")
        assert p is not None
        assert p.policy_type == "privacy"

    def test_case_insensitive_host(self, store: PolicyStore) -> None:
        p = store.find_canonical_by_url("https://ACME.example.com/privacy")
        assert p is not None

    def test_trailing_slash_stripped(self, store: PolicyStore) -> None:
        p = store.find_canonical_by_url("https://acme.example.com/privacy/")
        assert p is not None

    def test_www_prefix_ignored(self, store: PolicyStore) -> None:
        p = store.find_canonical_by_url("https://www.acme.example.com/privacy")
        assert p is not None

    def test_no_match_returns_none(self, store: PolicyStore) -> None:
        p = store.find_canonical_by_url("https://unknown.example.com/privacy")
        assert p is None

    def test_different_path_does_not_match(self, store: PolicyStore) -> None:
        # Path case/content should still discriminate.
        p = store.find_canonical_by_url("https://acme.example.com/other")
        assert p is None


# ── Regression: aliases, atomic reload, register_policy ─


def _uploaded_yaml(mock_storage: MagicMock) -> list[dict]:
    args, _ = mock_storage.upload.call_args
    assert args[1] == "companies.yaml"
    return yaml.safe_load(args[2].decode())


class TestUpsertCompaniesPreservesAliases:
    def test_existing_aliases_survive_rewrite(
        self, store: PolicyStore, mock_storage: MagicMock
    ) -> None:
        new = CompanyDocument(name="Initech", main_url="https://initech.example.com")
        store.upsert_companies([new])

        by_name = {e["name"]: e for e in _uploaded_yaml(mock_storage)}
        assert by_name["Acme Corp"]["aliases"] == ["acme"]
        assert by_name["Globex"]["aliases"] == ["globex corporation"]
        assert by_name["Initech"]["aliases"] == []
        # Stored slugs are kept.
        assert by_name["Acme Corp"]["slug"] == "acme-corp"

    def test_aliases_added_to_yaml_after_load_are_kept(
        self, store: PolicyStore, mock_storage: MagicMock
    ) -> None:
        """scripts/add_company_aliases.py edits the YAML out-of-process."""
        updated = yaml.safe_load(COMPANIES_YAML)
        updated[0]["aliases"] = ["acme", "acme inc"]
        mock_storage.download_text.side_effect = (
            lambda bucket, path: yaml.dump(updated)
        )

        store.upsert_companies([store.get_company(COMPANY_A_ID)])

        by_name = {e["name"]: e for e in _uploaded_yaml(mock_storage)}
        assert by_name["Acme Corp"]["aliases"] == ["acme", "acme inc"]


class TestReloadIsAtomic:
    def test_queries_see_old_corpus_during_reload(
        self, store: PolicyStore, mock_storage: MagicMock
    ) -> None:
        seen_during_load: list[int] = []

        def _download_all() -> dict[str, str]:
            # Observe the live store mid-reload.
            seen_during_load.append(store.count_policies())
            seen_during_load.append(store.count_companies())
            return {"acme-corp/privacy-policy.md": POLICY_A_MD}

        mock_storage.download_all_policies.side_effect = _download_all
        store.reload()

        assert seen_during_load == [2, 2]
        assert store.count_policies() == 1

    def test_failed_reload_keeps_old_corpus(
        self, store: PolicyStore, mock_storage: MagicMock
    ) -> None:
        mock_storage.download_all_policies.side_effect = RuntimeError("down")
        with pytest.raises(RuntimeError):
            store.reload()
        assert store.count_policies() == 2
        assert store.get_company_by_name("acme") is not None


class TestRegisterPolicyReplaces:
    def test_new_version_replaces_old_in_all_indexes(
        self, store: PolicyStore
    ) -> None:
        old = store.get_policy_by_source_url("https://acme.example.com/privacy")
        assert old is not None
        new_content = _CONTENT_A + " Updated with a brand new clause."
        new = old.model_copy(
            update={"id": md5_hash(new_content), "content": new_content, "version": 2}
        )

        store.register_policy(new)

        assert store.get_policy(old.id) is None
        assert store.get_policy(new.id) is new
        by_company = store.get_policies_by_company(COMPANY_A_ID)
        assert by_company == [new]
        assert store.count_policies() == 2


class TestCompanySlug:
    def test_loaded_companies_expose_slug(self, store: PolicyStore) -> None:
        dumped = {c.name: c.model_dump(mode="json") for c in store.list_companies()}
        assert dumped["Acme Corp"]["slug"] == "acme-corp"
        assert dumped["Globex"]["slug"] == "globex"

    def test_slug_derived_when_missing(self) -> None:
        c = CompanyDocument(name="Foo Bar, Inc.")
        assert c.slug == "foo-bar-inc"

    def test_companies_endpoint_includes_slug(self, store: PolicyStore) -> None:
        from plaindr.api.routers.companies import get_company, list_companies

        listed = list_companies(store=store)
        assert all(c["slug"] for c in listed)
        assert get_company(COMPANY_A_ID, store=store)["slug"] == "acme-corp"
