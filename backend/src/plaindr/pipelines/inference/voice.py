"""Spoken answers: the same documents as `retriever.py`, but short and fast."""

from plaindr.clients.policy_store import PolicyStore
from plaindr.config import Settings
from plaindr.pipelines.inference.claude import generate_answer
from plaindr.pipelines.inference.documents import AnyDoc, RAGResponse, to_sources
from plaindr.pipelines.inference.prompts import ANSWER_SYSTEM
from plaindr.pipelines.inference.retriever import (
    infer_intent,
    is_subjective,
    select_sources,
)

_VOICE_MODEL = "claude-haiku-4-5-20251001"
_VOICE_MAX_SOURCES = 4
_VOICE_MAX_TOKENS = 400


def query_voice(
    question: str,
    settings: Settings,
    store: PolicyStore,
    company_filter: str | None = None,
    policy_type_filter: str | None = None,
    *,
    user_id: str | None = None,
    organization_id: str | None = None,
) -> RAGResponse:
    """Low-latency RAG tuned for conversational voice.

    Differences from query():
      - Uses Haiku (2-3x faster than Sonnet)
      - Caps sources at 4 (less context = faster TTFT)
      - Short answer cap (400 tokens ~= 15s of speech)
      - Spoken-style prompt (no markdown, no brackets)
    """
    if is_subjective(question):
        return RAGResponse(
            answer=(
                "That's a subjective question I can't answer. "
                "I can only tell you what the policies actually say. "
                "Try asking something specific, like what data a company collects."
            ),
            sources=[],
            intent="subjective_refused",
            confidence="high",
        )

    policies = select_sources(
        question, settings, store, company_filter, policy_type_filter,
        max_sources=_VOICE_MAX_SOURCES,
        user_id=user_id,
        organization_id=organization_id,
    )
    intent = infer_intent(policies, company_filter)
    sources = to_sources(policies)

    if not policies:
        return RAGResponse(
            answer=(
                "I don't have that policy information in my knowledge base. "
                "Try asking about a different company."
            ),
            sources=[],
            intent=intent,
            confidence="none",
        )

    prompt = _build_voice_prompt(question, policies)
    answer = generate_answer(
        prompt,
        settings,
        system=ANSWER_SYSTEM,
        model=_VOICE_MODEL,
        max_tokens=_VOICE_MAX_TOKENS,
    )
    return RAGResponse(
        answer=answer,
        sources=sources,
        intent=intent,
        confidence="high",
        avg_relevance_score=1.0,
    )


def _build_voice_prompt(question: str, policies: list[AnyDoc]) -> str:
    """Build a prompt optimized for spoken responses.

    No markdown, no [Source N] brackets read aloud, short and direct.
    """
    context_parts = []
    for i, policy in enumerate(policies, 1):
        company = policy.title.split()[0] if policy.title else ""
        ptype = getattr(policy, "policy_type", "policy")
        context_parts.append(
            f"Document {i} ({company}, {ptype}):\n"
            f"{policy.content}"
        )
    context = "\n\n---\n\n".join(context_parts)

    return (
        "You are answering a user over voice. Keep responses to 2-3 short "
        "sentences, conversational tone, no markdown, no bullet points, "
        "no [Source N] citations (you can mention company name naturally). "
        "If the answer isn't in the documents, say so plainly in one "
        "sentence.\n\n"
        f"Question: {question}\n\n"
        f"Documents:\n{context}"
    )
