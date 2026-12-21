"""Spoken answers: short, free of screen formatting, and from the same
documents as the written answer next to them."""

from types import SimpleNamespace

from pydantic import SecretStr

from plaindr.pipelines.inference import retriever, voice
from plaindr.pipelines.inference.documents import RetrievalDoc
from tests.fake_claude import FakeClaude

SETTINGS = SimpleNamespace(anthropic_api_key=SecretStr("test-key"))


class FakeStore:
    """A library with ten policies of one company, or with nothing fitting."""

    def __init__(self, found: int = 10) -> None:
        self.policies = [
            RetrievalDoc(
                title=f"Acme policy {i}",
                content=f"Content of policy {i}.",
                source_url=f"https://acme.com/{i}",
                source_kind="canonical",
            )
            for i in range(found)
        ]

    def select_policies(self, *_filters: object) -> list[RetrievalDoc]:
        return self.policies

    def list_policies(self) -> list[RetrievalDoc]:
        return []

    def count_companies(self) -> int:
        return 130


def _prompt(claude: FakeClaude) -> str:
    return claude.sent["messages"][0]["content"]


def test_nothing_asks_for_tables_or_source_labels(claude: FakeClaude) -> None:
    """The long prompt for written answers was sent along with every lookup."""
    voice.query_voice("What data?", SETTINGS, FakeStore())
    system = claude.sent["system"][0]["text"]
    assert "read aloud" in system
    assert "[Source" not in system and "##" not in system


def test_a_current_model_answers_without_thinking_first(claude: FakeClaude) -> None:
    voice.query_voice("What data?", SETTINGS, FakeStore())
    assert claude.sent["model"] == "claude-haiku-5-5"
    assert claude.sent["thinking"] == {"type": "disabled"}


def test_voice_and_screen_answer_from_the_same_documents(claude: FakeClaude) -> None:
    """Voice read four, so it said "not in the documents" next to the answer."""
    list(retriever.query_stream("What data?", SETTINGS, FakeStore()))
    on_screen = {i for i in range(10) if f"Content of policy {i}." in _prompt(claude)}
    voice.query_voice("What data?", SETTINGS, FakeStore())
    spoken = {i for i in range(10) if f"Content of policy {i}." in _prompt(claude)}
    assert spoken == on_screen == set(range(8))


def test_uploaded_documents_cannot_give_instructions(claude: FakeClaude) -> None:
    voice.query_voice("What data?", SETTINGS, FakeStore())
    assert "<user_submitted>" in claude.sent["system"][0]["text"]


def test_a_missing_company_is_named_as_the_reason(claude: FakeClaude) -> None:
    answer = voice.query_voice("What does United say?", SETTINGS, FakeStore(found=0))
    assert "130 companies" in answer.answer
    assert answer.sources == []
    assert claude.sent == {}
