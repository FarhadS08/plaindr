"""Answer questions from whole policy documents.

Pick the relevant policies, put their full text in front of Claude and return
the answer with its sources. See `voice.py` for spoken answers.
"""

import json
import logging
import re
from collections.abc import Iterator

import anthropic

from plaindr.clients.policy_store import PolicyStore
from plaindr.config import Settings
from plaindr.models.policy import PolicyDocument
from plaindr.pipelines.inference.claude import generate_answer, stream_answer
from plaindr.pipelines.inference.documents import (
    AnyDoc,
    RAGResponse,
    RetrievalResult,
    to_sources,
)
from plaindr.pipelines.inference.planner import plan_policies
from plaindr.pipelines.inference.prompts import ANSWER_SYSTEM, build_answer_prompt
from plaindr.pipelines.inference.user_documents import fetch_user_documents

logger = logging.getLogger(__name__)

# Keeps a question under Anthropic's input tokens per minute.
MAX_SOURCES = 8

_SUBJECTIVE_RE = re.compile(
    r"\b(best|worst|safest|most ethical|most secure|better|worse"
    r"|recommend|recommendation)\b"
    r"|\bwhich .* should i\b",
    re.IGNORECASE,
)


def is_subjective(question: str) -> bool:
    """Detect subjective questions that require value judgments."""
    return _SUBJECTIVE_RE.search(question) is not None


def select_sources(
    question: str,
    settings: Settings,
    store: PolicyStore,
    company_filter: str | None,
    policy_type_filter: str | None,
    max_sources: int,
    *,
    user_id: str | None = None,
    organization_id: str | None = None,
) -> list[AnyDoc]:
    """Pick the documents to answer from, curated policies first.

    A question that names a company takes the fast path without a model.
    Everything else (jurisdictions, comparisons, open questions) goes to the
    planner. The caller's own documents fill the places that are left.
    """
    policies: list[AnyDoc] = list(
        store.select_policies(question, company_filter, policy_type_filter)
        or plan_policies(
            question, store, settings, policy_type_filter, max_sources=max_sources
        )
    )
    if len(policies) < max_sources and (user_id or organization_id):
        policies += fetch_user_documents(settings, user_id, organization_id)
    return policies[:max_sources]


def infer_intent(policies: list[AnyDoc], company_filter: str | None) -> str:
    """Infer query intent from selected policies."""
    if not policies:
        return "general"
    # Only canonical PolicyDocuments have an `author_id`; user submissions
    # don't. For intent inference we only count canonical docs, because
    # "single company" / "comparison" are company-corpus concepts.
    company_ids = {
        p.author_id for p in policies if isinstance(p, PolicyDocument)
    }
    if company_filter or len(company_ids) == 1:
        return "single_company"
    if len(company_ids) == 2:
        return "comparison"
    return "general"


def query(
    question: str,
    settings: Settings,
    store: PolicyStore,
    company_filter: str | None = None,
    policy_type_filter: str | None = None,
    *,
    user_id: str | None = None,
    organization_id: str | None = None,
) -> RAGResponse:
    """Context-window RAG: select policies, load full text, ask Claude.

    Single API call replaces the old 5-stage pipeline
    (classify → embed → search → rerank → answer).
    """
    # Hard refuse subjective questions before hitting the LLM
    if is_subjective(question):
        return RAGResponse(
            answer=(
                "That requires a subjective judgment I cannot make. "
                "I can only report what policies state factually. "
                "Try asking about specific policy provisions — for example, "
                "'What data does X collect?' or 'What are X's retention periods?'"
            ),
            sources=[],
            intent="subjective_refused",
            confidence="high",
        )

    # Choosing the documents can call Claude too, so these are for the errors.
    sources: list[RetrievalResult] = []
    intent = "general"
    try:
        policies = select_sources(
            question, settings, store, company_filter, policy_type_filter,
            max_sources=MAX_SOURCES,
            user_id=user_id,
            organization_id=organization_id,
        )
        intent = infer_intent(policies, company_filter)

        if not policies:
            return RAGResponse(
                answer="I couldn't find relevant policy information "
                "to answer that question.",
                sources=[],
                intent=intent,
                confidence="none",
            )

        sources = to_sources(policies, store)
        confidence = "high" if len(policies) <= 5 else "medium"
        prompt = build_answer_prompt(question, policies)
        answer = generate_answer(prompt, settings, system=ANSWER_SYSTEM)
    except anthropic.RateLimitError:
        logger.warning("Anthropic rate limit hit for query")
        return RAGResponse(
            answer=(
                "The AI service is temporarily rate-limited. "
                "Please wait a few seconds and try again, or ask a "
                "more specific question about a single company."
            ),
            sources=sources,
            intent=intent,
            confidence="none",
        )
    except anthropic.APIError as exc:
        logger.exception("Anthropic API error for query")
        return RAGResponse(
            answer=(
                f"Couldn't reach the AI service right now "
                f"({exc.__class__.__name__}). Please try again."
            ),
            sources=sources,
            intent=intent,
            confidence="none",
        )

    return RAGResponse(
        answer=answer,
        sources=sources,
        intent=intent,
        confidence=confidence,
        avg_relevance_score=1.0,
    )


def query_stream(
    question: str,
    settings: Settings,
    store: PolicyStore,
    company_filter: str | None = None,
    policy_type_filter: str | None = None,
    *,
    user_id: str | None = None,
    organization_id: str | None = None,
) -> Iterator[str]:
    """Streaming context-window RAG.

    Yields SSE-formatted events matching the old interface:
      - data: {"type":"sources",...}
      - data: {"type":"token","text":"..."}
      - data: {"type":"error","message":"..."}   (only on failure)
      - data: {"type":"done"}

    Any exception from planning or answer generation is logged and
    surfaced as an ``error`` frame followed by the normal ``done`` frame,
    so the client always sees a terminal event instead of a dropped
    connection.
    """
    try:
        yield from _query_stream_events(
            question, settings, store, company_filter, policy_type_filter,
            user_id=user_id,
            organization_id=organization_id,
        )
    except Exception:
        logger.exception("Streaming query failed")
        error_event = json.dumps({
            "type": "error",
            "message": _STREAM_ERROR_MESSAGE,
        })
        yield f"data: {error_event}\n\n"
        yield f"data: {json.dumps({'type': 'done'})}\n\n"


_STREAM_ERROR_MESSAGE = (
    "Something went wrong while generating the answer. Please try again."
)


def _query_stream_events(
    question: str,
    settings: Settings,
    store: PolicyStore,
    company_filter: str | None,
    policy_type_filter: str | None,
    *,
    user_id: str | None,
    organization_id: str | None,
) -> Iterator[str]:
    """Body of :func:`query_stream`; may raise — the wrapper handles it."""
    policies = select_sources(
        question, settings, store, company_filter, policy_type_filter,
        max_sources=MAX_SOURCES,
        user_id=user_id,
        organization_id=organization_id,
    )
    intent = infer_intent(policies, company_filter)
    sources = to_sources(policies, store)
    confidence = "high" if len(policies) <= 5 else "medium"

    sources_event = json.dumps({
        "type": "sources",
        "intent": intent,
        "sources": [
            {
                "text": s.text[:200],
                "source_url": s.source_url,
                "section_heading": s.section_heading,
                "company_name": s.company_name,
                "relevance_score": s.relevance_score,
                "source_kind": s.source_kind,
            }
            for s in sources
        ],
        "confidence": confidence,
        "avg_relevance_score": 1.0,
    })
    yield f"data: {sources_event}\n\n"

    if not policies:
        no_results = (
            "I couldn't find relevant policy information to answer that question."
        )
        yield f"data: {json.dumps({'type': 'token', 'text': no_results})}\n\n"
        yield f"data: {json.dumps({'type': 'done'})}\n\n"
        return

    prompt = build_answer_prompt(question, policies)
    for token in stream_answer(prompt, settings, system=ANSWER_SYSTEM):
        yield f"data: {json.dumps({'type': 'token', 'text': token})}\n\n"

    yield f"data: {json.dumps({'type': 'done'})}\n\n"
