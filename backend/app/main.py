"""FastAPI entrypoint for Commit-Auditor."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes.audit import router as audit_router
from app.core.config import get_settings
from app.models.audit import HealthOut

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
)
logger = logging.getLogger("commit_auditor")

settings = get_settings()


@asynccontextmanager
async def lifespan(_: FastAPI):
    logger.info("%s v%s starting", settings.app_name, settings.version)
    logger.info("Local repo paths allowed: %s", settings.allow_local_repos)
    yield
    logger.info("%s shutting down", settings.app_name)


# 👇 THIS IS THE VARIABLE UVICORN IS LOOKING FOR
app = FastAPI(
    title=settings.app_name,
    version=settings.version,
    description=(
        "Detect suspicious GitHub commits by comparing author and committer "
        "timestamps."
    ),
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(audit_router)


@app.get("/api/health", response_model=HealthOut, tags=["system"])
def health() -> HealthOut:
    return HealthOut(
        status="ok",
        version=settings.version,
        timestamp=datetime.now(timezone.utc),
    )