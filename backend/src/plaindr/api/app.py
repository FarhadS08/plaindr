"""FastAPI application factory — CORS, lifespan, router mounting."""

import logging
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from plaindr.api.dependencies import (
    get_settings,
    policy_store_loaded,
    warm_policy_store,
)
from plaindr.api.routers import (
    companies,
    diffs,
    policies,
    query,
    store_admin,
    user_policies,
    voice,
)

logger = logging.getLogger(__name__)


_WARM_UP_PAUSE = 5.0  # seconds between two attempts


def _warm_store(stop: threading.Event) -> None:
    """Load the PolicyStore, trying again until it works or the app stops."""
    while not stop.is_set():
        try:
            warm_policy_store()
            return
        except Exception:
            logger.exception("Loading the PolicyStore failed, trying again")
        stop.wait(_WARM_UP_PAUSE)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Load the policies in the background while the app runs.

    PolicyStore loads ~500 files from Supabase, which takes 30-60s. Until
    then /ready answers 503, so that Railway keeps sending visitors to the
    previous deployment. No visitor can trigger a load meanwhile, which is
    why the warm-up has to try again after a failure.
    """
    get_settings()
    stop = threading.Event()
    # A daemon, because the process must not wait for a load when it stops.
    threading.Thread(
        target=_warm_store, args=(stop,), name="policy-store-warm-up", daemon=True
    ).start()
    yield
    stop.set()


def create_app() -> FastAPI:
    """Build and configure the FastAPI application."""
    settings = get_settings()
    app = FastAPI(
        title="Plaindr API",
        description="AI Policy Manager — RAG-powered policy intelligence",
        version="0.1.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(policies.router, prefix="/api")
    app.include_router(diffs.router, prefix="/api")
    app.include_router(companies.router, prefix="/api")
    app.include_router(query.router, prefix="/api")
    app.include_router(voice.router, prefix="/api")
    app.include_router(store_admin.router, prefix="/api")
    app.include_router(user_policies.router, prefix="/api")

    # Both are async on purpose: plain functions share a thread pool that fills
    # up with requests waiting for the PolicyStore during startup.
    @app.get("/health")
    async def _health() -> dict:
        """The process answers."""
        return {"status": "ok"}

    @app.get("/ready")
    async def _ready() -> JSONResponse:
        """Tell Railway whether this deployment can answer visitors.

        503 until the policies are loaded for the first time, then always 200.
        """
        if not policy_store_loaded.is_set():
            return JSONResponse({"status": "loading"}, status_code=503)
        return JSONResponse({"status": "ok"})

    return app
