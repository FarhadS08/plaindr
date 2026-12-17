"""Company domain model — companies whose AI policies we track."""

import re
from uuid import UUID, uuid4

from pydantic import BaseModel, Field, HttpUrl, field_validator, model_validator


class CompanyDocument(BaseModel):
    """A company whose AI policies are tracked by the system."""

    id: UUID = Field(default_factory=uuid4)
    name: str
    # Category can be missing for companies discovered via policy URLs
    category: str = "unknown"
    # main_url is a nice-to-have homepage link — not every company has
    # one recorded (especially those added via policy-URL backfills).
    main_url: HttpUrl | None = None
    # Set when a company is added via a user's Library submission, so
    # promoted-to-canonical companies can be audited or rolled back
    # later. None for the seeded corpus.
    origin_user_id: str | None = None
    # URL-safe identifier the frontend uses for `?company=<slug>` links.
    # Read from companies.yaml when present, otherwise derived from the
    # name (same rule the YAML writer uses) so it's always populated.
    slug: str | None = None

    @field_validator("main_url", mode="before")
    @classmethod
    def _coerce_empty_url(cls, v: object) -> object:
        """Treat empty string as None — Pydantic's HttpUrl rejects ''."""
        if v in ("", None):
            return None
        return v

    @field_validator("origin_user_id", mode="before")
    @classmethod
    def _coerce_empty_origin(cls, v: object) -> object:
        """Treat empty string as None — yaml stores '' for absent ids."""
        if v in ("", None):
            return None
        return v

    @model_validator(mode="after")
    def _default_slug(self) -> "CompanyDocument":
        """Derive ``slug`` from ``name`` when storage didn't provide one."""
        if not self.slug:
            self.slug = re.sub(r"[^a-z0-9]+", "-", self.name.lower()).strip("-")
        return self
