"""The name that the website shows next to each source of an answer."""

import json
from unittest.mock import MagicMock

import pytest

from plaindr.models.policy import PolicyDocument
from plaindr.pipelines.inference import retriever, voice
from plaindr.pipelines.inference.documents import RetrievalDoc
from tests.fake_claude import FakeClaude

_OWN = RetrievalDoc(
    title="Employee handbook 2027",
    content="Our own rules.",
    source_url="https://intranet.example.com/rules",
    source_kind="user_submission",
)


@pytest.fixture
def store(
    policy_document: PolicyDocument, monkeypatch: pytest.MonkeyPatch
) -> MagicMock:
    """One curated policy, whose title says less than the company's name."""
    policy = policy_document.model_copy(update={"title": "Hugging"})
    store = MagicMock()
    store.select_policies.return_value = [policy]
    store.get_company_name.side_effect = {policy.author_id: "Hugging Face"}.get
    monkeypatch.setattr(retriever, "fetch_user_documents", lambda *_: [_OWN])
    return store


def test_sources_have_the_real_name_and_none_is_made_up(
    store: MagicMock, claude: FakeClaude
) -> None:
    """A user's own document had the first word of its title as the company."""
    question = "What does Hugging Face say?"
    answers = [
        retriever.query(question, MagicMock(), store, user_id="user-1"),
        voice.query_voice(question, MagicMock(), store, user_id="user-1"),
    ]
    for answer in answers:
        assert [s.company_name for s in answer.sources] == ["Hugging Face", ""]

    event = next(
        retriever.query_stream(question, MagicMock(), store, user_id="user-1")
    )
    sources = json.loads(event.removeprefix("data: "))["sources"]
    assert [s["company_name"] for s in sources] == ["Hugging Face", ""]
