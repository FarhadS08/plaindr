"""Save a policy and keep its history.

    policies/<company>/<file>.md            the current text, with frontmatter
    archive/<company>/<file>/v3.md          an earlier version
    archive/<company>/<file>/v3-to-v4.json  what changed, and what it means
"""

import logging
import re
from typing import NamedTuple
from urllib.parse import urlparse

import yaml

from plaindr.clients.policy_store import PolicyStore
from plaindr.clients.storage import SupabaseStorageClient
from plaindr.config import Settings
from plaindr.models.diff import DiffDocument
from plaindr.models.policy import PolicyDocument
from plaindr.pipelines.feature.run_result import PipelineResult
from plaindr.pipelines.inference.analyzer import analyze_policy_change
from plaindr.pipelines.inference.differ import (
    DiffHunk,
    compute_diff,
    diff_summary_stats,
    diff_to_unified_text,
)
from plaindr.utils.hashing import md5_hash, semantic_hash

logger = logging.getLogger(__name__)


class _File(NamedTuple):
    """Where a policy is saved. The archive uses the same names."""

    folder: str
    name: str

    @property
    def stem(self) -> str:
        return self.name.removesuffix(".md")


class _Replacement(NamedTuple):
    """The copy that takes the place of the saved one."""

    doc: PolicyDocument
    report: DiffDocument | None  # None if it isn't a new version
    cosmetic: bool  # Claude judged that only the page around it changed


def save_policy(
    doc: PolicyDocument,
    settings: Settings,
    storage: SupabaseStorageClient,
    store: PolicyStore,
    result: PipelineResult,
) -> None:
    """Save a freshly read policy, and count in `result` what that meant.

    A new policy is written. A changed one becomes the next version: the old
    text is archived together with an analysis of the difference. An unchanged
    one is left alone.
    """
    saved = store.get_policy_by_source_url(str(doc.source_url))
    company = store.get_company_name(doc.author_id) or doc.title

    # Archiving comes first: if it fails, the only copy of the old text must
    # not be overwritten. The change is then found again next week.
    replacement = None
    try:
        file = _file_for(doc, saved, company, settings, storage)
        if saved is not None:
            replacement = _replace(saved, doc, company, file, settings, storage)
            if replacement is None:
                result.policies_unchanged += 1
                return
            doc = replacement.doc
        storage.upload_policy(file.folder, file.name, _to_markdown(doc, company))
        store.register_policy(
            doc.model_copy(update={"storage_path": f"{file.folder}/{file.name}"})
        )
    except Exception as e:
        result.saves_failed += 1
        result.errors.append(f"Storage upload failed {doc.source_url}: {e}")
        logger.exception("Storage upload failed for %s", doc.source_url)
        return

    if replacement is None:
        result.policies_new += 1
    elif replacement.report is not None:
        result.policies_changed += 1
        result.diffs_computed += 1
        result.analyses_failed += replacement.report.analysis is None
    else:
        result.policies_unchanged += 1
        result.cosmetic_changes += replacement.cosmetic


def _replace(
    saved: PolicyDocument,
    doc: PolicyDocument,
    company: str,
    file: _File,
    settings: Settings,
    storage: SupabaseStorageClient,
) -> _Replacement | None:
    """Archive the saved copy and return the one that takes its place.

    None if there is no reason to replace it.
    """
    if saved.id == doc.id:
        return None
    hunks = _changes(saved, doc)
    # Copies saved until December 2026 lost characters like € and é. Replace
    # such a copy even if nothing else differs: as long as it says "10", a
    # change from €10 to £10 can't be noticed.
    regains_characters = saved.content.isascii() and not doc.content.isascii()
    if not hunks and not regains_characters:
        return None

    new_version = doc.model_copy(update={"version": saved.version + 1})
    report = _analyse(saved, new_version, hunks, company, settings)
    if report is not None:
        # The text first, so that no report is about a version that is missing.
        _archive(file, f"v{saved.version}.md", saved.content, storage)
        name = f"v{saved.version}-to-v{new_version.version}.json"
        _archive(file, name, report.model_dump_json(indent=2), storage)
        return _Replacement(new_version, report, cosmetic=False)

    # Keep the new copy, so the same difference isn't analysed (and paid for)
    # again next week, but don't call it a new version. Archive the old one
    # all the same, in case it did matter.
    name = f"v{saved.version}-{saved.id[:8]}.md"
    _archive(file, name, saved.content, storage)
    # The date stays too: the site shows it as the time of the last change.
    same_version = doc.model_copy(
        update={"version": saved.version, "scraped_at": saved.scraped_at}
    )
    return _Replacement(same_version, report=None, cosmetic=bool(hunks))


def _changes(saved: PolicyDocument, doc: PolicyDocument) -> list[DiffHunk]:
    """What changed in the wording; empty if only the formatting did.

    Pages differ from one reading to the next in spaces, link syntax and
    swapped buttons.
    """
    if semantic_hash(saved.content) == semantic_hash(doc.content):
        hunks = []
    else:
        hunks = compute_diff(saved.content, doc.content)
    if not hunks:
        logger.info("Only the formatting changed: %s", doc.source_url)
    return hunks


def _analyse(
    old: PolicyDocument,
    new: PolicyDocument,
    hunks: list[DiffHunk],
    company: str,
    settings: Settings,
) -> DiffDocument | None:
    """Ask Claude what a change means, and return the report to save.

    None if nothing changed, or only the page around the policy did. If the
    analysis fails, the report says so: no change may go unnoticed.
    """
    if not hunks:
        return None
    diff_text = diff_to_unified_text(hunks)
    analysis = error = None
    try:
        analysis = analyze_policy_change(
            company_name=company,
            policy_type=old.policy_type,
            old_effective_date=old.effective_date,
            new_effective_date=new.effective_date,
            diff_text=diff_text,
            settings=settings,
        )
    except Exception as e:
        error = str(e)
        logger.exception("AI analysis failed for %s", old.source_url)

    if analysis is not None and not analysis.policy_changed:
        logger.info(
            "Only the page around it changed: %s (%s)",
            old.source_url,
            analysis.summary,
        )
        return None

    return DiffDocument(
        id=f"{old.id}_{new.id}",
        source_url=old.source_url,
        author_id=old.author_id,
        old_version_id=old.id,
        new_version_id=new.id,
        old_version=old.version,
        new_version=new.version,
        old_effective_date=old.effective_date,
        new_effective_date=new.effective_date,
        diff_text=diff_text,
        stats=diff_summary_stats(hunks),
        analysis=analysis,
        analysis_status="completed" if analysis else "failed",
        analysis_error=error,
    )


def _archive(
    file: _File, name: str, content: str, storage: SupabaseStorageClient
) -> None:
    storage.upload_archive(file.folder, file.stem, name, content)


def _file_for(
    doc: PolicyDocument,
    saved: PolicyDocument | None,
    company: str,
    settings: Settings,
    storage: SupabaseStorageClient,
) -> _File:
    # Go back to the same file: the names of two pages can be equal (/terms/en
    # and /privacy/en), and then one would replace the other.
    if saved is not None and saved.storage_path:
        return _File(*saved.storage_path.split("/", 1))
    last_part = urlparse(str(doc.source_url)).path.strip("/").split("/")[-1]
    name = _slugify(last_part or doc.policy_type) or doc.policy_type
    folder = _slugify(company)
    if saved is None:
        # Ask storage, not the store: it leaves out files that it can't read.
        files = storage.list_files(settings.policies_bucket, folder)
        if f"{folder}/{name}.md" in {f["name"] for f in files}:
            name = f"{name}-{md5_hash(str(doc.source_url))[:8]}"
    return _File(folder, f"{name}.md")


def _slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def _to_markdown(doc: PolicyDocument, company: str) -> str:
    frontmatter = {
        "source_url": str(doc.source_url),
        "company": company,
        "company_id": str(doc.author_id),
        "policy_type": doc.policy_type,
        "title": doc.title,
        "effective_date": str(doc.effective_date) if doc.effective_date else None,
        "scraped_at": doc.scraped_at.isoformat(),
        "content_hash": doc.id,
        "version": doc.version,
        "summary": doc.summary,
    }
    header = yaml.dump(frontmatter, default_flow_style=False, allow_unicode=True)
    return f"---\n{header}---\n\n{doc.content}"
