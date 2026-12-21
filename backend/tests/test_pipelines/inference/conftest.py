import pytest

from plaindr.pipelines.inference import analyzer, claude
from tests.fake_claude import FakeClaude


@pytest.fixture(name="claude")
def fake_claude(monkeypatch: pytest.MonkeyPatch) -> FakeClaude:
    fake = FakeClaude()
    monkeypatch.setattr(claude, "_client", fake.client)
    monkeypatch.setattr(analyzer.anthropic, "Anthropic", fake.client)
    return fake
