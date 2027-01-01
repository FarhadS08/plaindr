"""What answers are built from, and what an answer looks like."""

from dataclasses import dataclass
from typing import Literal

from plaindr.clients.policy_store import PolicyStore
from plaindr.models.policy import PolicyDocument

# "canonical" = from the curated corpus, "user_submission" = submitted by the
# calling user, "org_submission" = submitted by a teammate in the caller's
# active org. The website badges citations with it.
SourceKind = Literal["canonical", "user_submission", "org_submission"]


@dataclass
class RetrievalResult:
    """A policy source used in the answer."""

    text: str
    source_url: str
    section_heading: str
    policy_summary: str
    company_name: str
    relevance_score: float = 1.0
    source_kind: SourceKind = "canonical"


@dataclass
class RetrievalDoc:
    """A user's own document, interchangeable with `PolicyDocument` below.

    Submissions don't have the MD5 `id` or UUID `author_id` that
    `PolicyDocument` requires.
    """

    title: str
    content: str
    source_url: str
    source_kind: SourceKind
    policy_type: str = "user_submission"
    summary: str | None = None
    # Owner identity echoed back in the prompt tag. Purely informational.
    owner: str = ""


# Everything that prompts and source lists accept.
AnyDoc = PolicyDocument | RetrievalDoc


@dataclass
class RAGResponse:
    """Complete RAG response with answer and sources."""

    answer: str
    sources: list[RetrievalResult]
    intent: str
    confidence: str = "high"
    avg_relevance_score: float = 0.0


def source_kind(doc: AnyDoc) -> SourceKind:
    """Where a document came from."""
    return doc.source_kind if isinstance(doc, RetrievalDoc) else "canonical"


def to_sources(policies: list[AnyDoc], store: PolicyStore) -> list[RetrievalResult]:
    """List the documents behind an answer.

    Keeps the full content so that the evaluation script and the website can
    check claims against the actual text. A user's own document has no company,
    and the website shows its host instead.
    """
    return [
        RetrievalResult(
            text=policy.content,
            source_url=str(policy.source_url),
            section_heading=policy.title,
            policy_summary=policy.summary or "",
            company_name=(
                store.get_company_name(policy.author_id) or ""
                if isinstance(policy, PolicyDocument)
                else ""
            ),
            source_kind=source_kind(policy),
        )
        for policy in policies
    ]
