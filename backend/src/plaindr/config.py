"""Centralized configuration loaded from environment variables."""

from pathlib import Path

from pydantic import SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_ROOT_ENV = Path(__file__).resolve().parents[3] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(_ROOT_ENV),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Supabase (replaces MongoDB + Pinecone)
    supabase_url: str
    supabase_service_key: SecretStr
    policies_bucket: str = "policies"
    archive_bucket: str = "policies-archive"

    # User-submitted policies (new feature)
    # Separate bucket so the canonical pipeline can keep doing bulk
    # reads of `policies_bucket` without tripping over user-private
    # markdown. The feature flag lets us ship the table + endpoints
    # dark before we flip it on for production traffic.
    user_policies_bucket: str = "user-policies"
    user_policies_enabled: bool = False
    # When a user submits a URL we already track canonically and the
    # content hash differs from the stored version, this flag decides
    # whether the user's submission triggers a canonical update
    # (archive old, diff, re-analyze, version bump) or is treated as
    # a read-only mirror. Off by default — we want to be deliberate
    # about who can move the canonical baseline.
    user_policies_can_update_canonical: bool = False

    # Scraper backend: "playwright" | "firecrawl" | "hybrid"
    scraper_backend: str = "hybrid"

    # Firecrawl (optional in playwright-only mode)
    firecrawl_api_key: SecretStr = SecretStr("")

    # Anthropic (diff analysis + RAG answer generation)
    anthropic_api_key: SecretStr = SecretStr("")

    # ElevenLabs (voice agent). The agent ID isn't secret: the agent only
    # accepts signed URLs, which need the API key.
    elevenlabs_api_key: SecretStr = SecretStr("")
    elevenlabs_agent_id: str = "agent_2701kcbghv37fdjrz3q3br2xnsrk"

    @field_validator(
        "anthropic_api_key",
        "firecrawl_api_key",
        "elevenlabs_api_key",
        "supabase_service_key",
        mode="before",
    )
    @classmethod
    def _coerce_secret(cls, v: object) -> SecretStr:
        """Accept plain str from env, wrap as SecretStr."""
        if isinstance(v, SecretStr):
            return v
        return SecretStr(str(v or ""))

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _parse_cors_origins(cls, v: object) -> object:
        """Accept either JSON array OR comma-separated string.

        Pydantic v2 defaults to strict JSON for list fields, which
        means `CORS_ORIGINS=https://a.com,https://b.com` crashes
        boot. Railway / Vercel / most PaaS panels only accept plain
        strings in their env-var editors, so we fall back to splitting
        on commas when JSON parsing fails.
        """
        if not isinstance(v, str):
            return v
        raw = v.strip()
        if not raw:
            return []
        if raw.startswith("["):
            # JSON array — let pydantic's default parser handle it.
            return raw
        return [p.strip() for p in raw.split(",") if p.strip()]

    # Playwright settings
    playwright_headless: bool = True
    playwright_screenshot_dir: str = "logs/screenshots"
    playwright_timeout_ms: int = 30000
    playwright_navigation_timeout_ms: int = 60000

    # FastAPI server
    api_host: str = "0.0.0.0"
    api_port: int = 8000
    cors_origins: list[str] = [
        "http://localhost:3000",
        "http://localhost:5173",
    ]

    # Admin + runtime flags
    admin_token: str = ""  # required for /api/store/reload
    debug: bool = False  # relaxes some checks in dev (never enable in prod)
