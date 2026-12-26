"""The policy store is loaded once, however many requests arrive meanwhile."""

import asyncio
import threading
import time
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import httpx
import pytest
from fastapi import HTTPException

from plaindr.api import dependencies
from plaindr.api.app import create_app

_CALLERS = 8


class _SlowStore:
    """Counts its loads. Each one takes long enough for callers to overlap."""

    loads = 0
    failures_left = 0
    _count_lock = threading.Lock()

    def __init__(self, storage: object, settings: object) -> None:
        self.loaded = False

    def load(self) -> None:
        with self._count_lock:
            type(self).loads += 1
            fails = type(self).failures_left > 0
            if fails:
                type(self).failures_left -= 1
        time.sleep(0.1)
        if fails:
            raise ConnectionError("storage is unreachable")
        self.loaded = True


def _clear_caches() -> None:
    for name in ("get_policy_store", "_load_policy_store"):
        clear = getattr(getattr(dependencies, name, None), "cache_clear", None)
        if clear:
            clear()
    dependencies._last_failure = None


@pytest.fixture
def slow_store(monkeypatch: pytest.MonkeyPatch) -> Iterator[type[_SlowStore]]:
    monkeypatch.setattr(_SlowStore, "loads", 0)
    monkeypatch.setattr(_SlowStore, "failures_left", 0)
    monkeypatch.setattr(dependencies, "PolicyStore", _SlowStore)
    monkeypatch.setattr(dependencies, "get_storage_client", lambda: object())
    _clear_caches()
    yield _SlowStore
    _clear_caches()


def test_simultaneous_first_calls_share_one_load(
    slow_store: type[_SlowStore],
) -> None:
    start = threading.Barrier(_CALLERS)

    def call() -> object:
        start.wait()
        return dependencies.get_policy_store()

    with ThreadPoolExecutor(_CALLERS) as pool:
        futures = [pool.submit(call) for _ in range(_CALLERS)]
        stores = [f.result() for f in futures]

    assert slow_store.loads == 1
    assert all(s is stores[0] for s in stores)
    assert stores[0].loaded


def test_requests_waiting_for_a_failed_load_do_not_repeat_it(
    slow_store: type[_SlowStore],
) -> None:
    slow_store.failures_left = _CALLERS
    start = threading.Barrier(_CALLERS)

    def call() -> Exception | None:
        start.wait()
        try:
            dependencies.get_policy_store()
        except Exception as exc:
            return exc
        return None

    with ThreadPoolExecutor(_CALLERS) as pool:
        futures = [pool.submit(call) for _ in range(_CALLERS)]
        errors = [f.result() for f in futures]

    assert slow_store.loads == 1
    refused = [e for e in errors if isinstance(e, HTTPException)]
    assert len(refused) == _CALLERS - 1
    assert {e.status_code for e in refused} == {503}
    assert all(int((e.headers or {})["Retry-After"]) > 0 for e in refused)


def test_a_failed_load_is_tried_again(
    slow_store: type[_SlowStore], monkeypatch: pytest.MonkeyPatch
) -> None:
    now = 1000.0
    clock = SimpleNamespace(monotonic=lambda: now)
    monkeypatch.setattr(dependencies, "time", clock, raising=False)
    slow_store.failures_left = 1
    with pytest.raises(ConnectionError):
        dependencies.get_policy_store()
    now += 60
    assert dependencies.get_policy_store().loaded
    assert slow_store.loads == 2


def test_health_answers_while_many_requests_wait_for_the_store() -> None:
    """Waiting requests can fill the thread pool; /health must not need it."""
    release = threading.Event()

    class _EmptyStore:
        def list_companies(self) -> list:
            return []

    def waiting_store() -> _EmptyStore:
        release.wait(timeout=10)
        return _EmptyStore()

    app = create_app()
    app.dependency_overrides[dependencies.get_policy_store] = waiting_store

    async def scenario() -> int:
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://test"
        ) as client:
            waiting = [
                asyncio.create_task(client.get("/api/companies")) for _ in range(60)
            ]
            await asyncio.sleep(0.2)
            try:
                health = await asyncio.wait_for(client.get("/health"), timeout=2)
                return health.status_code
            finally:
                release.set()
                await asyncio.gather(*waiting)

    assert asyncio.run(scenario()) == 200
