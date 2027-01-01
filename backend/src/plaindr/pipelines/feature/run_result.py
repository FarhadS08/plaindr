"""What a run of the pipeline did, and what went wrong."""

import logging
from dataclasses import dataclass, field, fields
from datetime import UTC, datetime
from pathlib import Path

logger = logging.getLogger(__name__)


@dataclass
class CompletenessEntry:
    """A single entry in the completeness report."""

    level: str  # FAILED, WARNING, LOW_CONFIDENCE, INFO
    url: str
    message: str
    error_type: str = ""


@dataclass
class PipelineResult:
    """Summary of a full pipeline run."""

    companies_upserted: int = 0
    tasks_total: int = 0
    tasks_from_csv: int = 0
    tasks_from_discovery: int = 0
    scrape_success: int = 0
    scrape_failed: int = 0
    content_rejected: int = 0
    wrong_page: int = 0
    smart_escalations: int = 0
    smart_escalation_recovered: int = 0
    pdfs_extracted: int = 0
    iframes_detected: int = 0
    policies_new: int = 0
    policies_changed: int = 0
    policies_unchanged: int = 0
    policies_duplicate: int = 0
    saves_failed: int = 0
    diffs_computed: int = 0
    analyses_failed: int = 0
    cosmetic_changes: int = 0
    out_of_credits: bool = False
    errors: list[str] = field(default_factory=list)
    completeness_entries: list[CompletenessEntry] = field(default_factory=list)

    def failure_reason(self) -> str | None:
        """Why the run counts as failed, or None if it did its work.

        A few failed pages or analyses are normal; all of them failing means
        something is broken (scraper, storage, AI key or model). Saving is
        tried several times, so even one failure there means trouble.
        """
        if self.out_of_credits:
            return (
                "no credits left at the scraping service, only "
                f"{self.scrape_success} of {self.tasks_total} pages were checked"
            )
        if self.tasks_total and not self.scrape_success:
            return f"none of the {self.tasks_total} pages could be read"
        if self.scrape_failed > self.tasks_total / 2:
            return (
                f"{self.scrape_failed} of {self.tasks_total} pages could not be read"
            )
        if self.wrong_page > self.tasks_total / 2:
            return (
                f"{self.wrong_page} of {self.tasks_total} pages showed something "
                "other than the saved policy"
            )
        unusable = self.scrape_failed + self.content_rejected + self.wrong_page
        if unusable > self.tasks_total / 2:
            return (
                f"{unusable} of {self.tasks_total} pages gave no usable text "
                f"({self.scrape_failed} could not be read, {self.content_rejected} "
                f"showed no policy, {self.wrong_page} showed something else)"
            )
        analyzed = self.diffs_computed + self.cosmetic_changes
        if analyzed and self.analyses_failed >= analyzed:
            return f"the AI analysis failed for all {self.diffs_computed} changes"
        if self.saves_failed:
            return f"{self.saves_failed} new or changed policies could not be saved"
        return None

    def summary(self) -> str:
        """The counts that are not zero. Each problem was logged when it happened."""
        counts = (
            f"{f.name}={getattr(self, f.name)}"
            for f in fields(self)
            if isinstance(getattr(self, f.name), int) and getattr(self, f.name)
        )
        return ", ".join(counts) or "nothing to do"


def write_completeness_report(
    result: PipelineResult,
    run_type: str,
) -> Path | None:
    """Write a completeness report log file after a pipeline run.

    The report lists every URL that had a problem — failures,
    content rejections, low-confidence acceptances, and warnings.
    This enables manual review of risky results before using the
    data for compliance decisions.

    Reports are written to logs/completeness/ with timestamps.
    Returns the path to the report file, or None if nothing to report.
    """
    if not result.completeness_entries and not result.errors:
        logger.info("Completeness report: no issues to report")
        return None

    log_dir = Path("logs/completeness")
    log_dir.mkdir(parents=True, exist_ok=True)

    timestamp = datetime.now(UTC).strftime("%Y%m%d_%H%M%S")
    report_path = log_dir / f"{run_type}_{timestamp}.log"

    lines: list[str] = []
    lines.append(f"# Plaindr Completeness Report — {run_type}")
    lines.append(f"# Generated: {datetime.now(UTC).isoformat()}")
    lines.append("#")
    lines.append("# Summary:")
    lines.append(f"#   Tasks total:       {result.tasks_total}")
    lines.append(f"#   Scrape success:     {result.scrape_success}")
    lines.append(f"#   Scrape failed:      {result.scrape_failed}")
    lines.append(f"#   Content rejected:   {result.content_rejected}")
    lines.append(f"#   Smart escalations:  {result.smart_escalations}")
    lines.append(f"#   Escalation recovered: {result.smart_escalation_recovered}")
    lines.append(f"#   PDFs extracted:     {result.pdfs_extracted}")
    lines.append(f"#   Iframes detected:   {result.iframes_detected}")
    lines.append(f"#   Policies new:       {result.policies_new}")
    lines.append(f"#   Policies changed:   {result.policies_changed}")
    lines.append(f"#   Policies unchanged: {result.policies_unchanged}")
    lines.append("")

    # Group entries by level for readability
    for level in ("FAILED", "WARNING", "LOW_CONFIDENCE", "INFO"):
        entries = [e for e in result.completeness_entries if e.level == level]
        if not entries:
            continue
        lines.append(f"## {level} ({len(entries)} entries)")
        lines.append("")
        for entry in entries:
            error_suffix = f" [{entry.error_type}]" if entry.error_type else ""
            lines.append(f"[{entry.level}]{error_suffix} {entry.url}")
            lines.append(f"  {entry.message}")
            lines.append("")

    report_text = "\n".join(lines)
    report_path.write_text(report_text)

    logger.info(
        "Completeness report written to %s (%d entries)",
        report_path,
        len(result.completeness_entries),
    )
    return report_path
