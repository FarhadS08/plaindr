"""The policy store is loaded once, however many requests arrive meanwhile."""

import asyncio
import threading
import time
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from plaindr.api import app as app_module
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
    if hasattr(dependencies, "policy_store_loaded"):
        dependencies.policy_store_loaded.clear()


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


def _wait_until(condition: Callable[[], bool]) -> None:
    deadline = time.monotonic() + 5
    while not condition():
        assert time.monotonic() < deadline, "waited too long"
        time.sleep(0.01)


def _warm_up_threads() -> list[threading.Thread]:
    return [t for t in threading.enumerate() if t.name == "policy-store-warm-up"]


def test_ready_is_ok_only_once_the_store_is_loaded(
    slow_store: type[_SlowStore],
) -> None:
    client = TestClient(create_app())
    assert client.get("/ready").status_code == 503
    dependencies.get_policy_store()
    assert client.get("/ready").status_code == 200


def test_ready_stays_ok_during_and_after_a_failed_reload(
    slow_store: type[_SlowStore], monkeypatch: pytest.MonkeyPatch
) -> None:
    app = create_app()
    settings = SimpleNamespace(admin_token="test-admin")
    app.dependency_overrides[dependencies.get_settings] = lambda: settings
    client = TestClient(app, raise_server_exceptions=False)
    dependencies.get_policy_store()
    during: list[int] = []

    def reload(_store: object) -> None:
        during.append(client.get("/ready").status_code)
        raise ConnectionError("storage is unreachable")

    monkeypatch.setattr(_SlowStore, "reload", reload, raising=False)
    headers = {"X-Admin-Token": "test-admin"}
    assert client.post("/api/store/reload", headers=headers).status_code == 500
    assert during == [200]
    assert client.get("/ready").status_code == 200


def test_the_warm_up_tries_again_until_the_store_is_loaded(
    slow_store: type[_SlowStore], monkeypatch: pytest.MonkeyPatch
) -> None:
    """Nobody else would: without a 200 from /ready no visitor arrives."""
    monkeypatch.setattr(app_module, "_WARM_UP_PAUSE", 0.01, raising=False)
    slow_store.failures_left = 2
    with TestClient(create_app()) as client:
        _wait_until(lambda: client.get("/ready").status_code == 200)
        assert slow_store.loads == 3
        _wait_until(lambda: not _warm_up_threads())
    assert slow_store.loads == 3


def test_the_warm_up_stops_at_shutdown(
    slow_store: type[_SlowStore], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(app_module, "_WARM_UP_PAUSE", 60, raising=False)
    slow_store.failures_left = 100
    with TestClient(create_app()):
        _wait_until(lambda: dependencies._last_failure is not None)
        assert _warm_up_threads()
    _wait_until(lambda: not _warm_up_threads())
    assert slow_store.loads == 1


def test_health_answers_while_many_requests_wait_for_the_store(
    slow_store: type[_SlowStore],
) -> None:
    """They can fill the thread pool, which these two must not need."""
    release = threading.Event()

    class _EmptyStore:
        def list_companies(self) -> list:
            return []

    def waiting_store() -> _EmptyStore:
        release.wait(timeout=10)
        return _EmptyStore()

    app = create_app()
    app.dependency_overrides[dependencies.get_policy_store] = waiting_store

    async def scenario() -> list[int]:
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://test"
        ) as client:
            waiting = [
                asyncio.create_task(client.get("/api/companies")) for _ in range(60)
            ]
            await asyncio.sleep(0.2)
            try:
                return [
                    (await asyncio.wait_for(client.get(path), timeout=2)).status_code
                    for path in ("/health", "/ready")
                ]
            finally:
                release.set()
                await asyncio.gather(*waiting)

    assert asyncio.run(scenario()) == [200, 503]
