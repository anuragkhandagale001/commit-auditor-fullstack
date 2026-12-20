"""Audit API endpoints: submit, poll, cancel, rate-limit."""

from __future__ import annotations

import logging
import uuid
from dataclasses import asdict
from typing import Any

import requests
from fastapi import APIRouter, BackgroundTasks, HTTPException, status

from app.core.auditor import (
    AuditCancelledError,
    AuditError,
    CommitAuditor,
    RepoAuditPartial,
)
from app.core.config import get_settings
from app.core.github_api import GitHubRateLimitError
from app.core.task_store import TaskStore
from app.models.audit import (
    AuditAccepted,
    AuditRequest,
    AuditTaskOut,
    RateLimitOut,
    TaskStatus,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api", tags=["audit"])

_settings = get_settings()
task_store = TaskStore(ttl_seconds=_settings.task_ttl_seconds)


def _run_audit(task_id: str, request: AuditRequest) -> None:
    if task_store.is_cancelled(task_id):
        return
    task_store.mark_running(task_id)

    def on_progress(ratio: float, message: str) -> None:
        task_store.update(task_id, progress=ratio, message=message)

    auditor_ref: dict[str, Any] = {}

    def on_repo_complete(partial: RepoAuditPartial, completed: int, total: int) -> None:
        try:
            partial_dict = asdict(partial) if hasattr(partial, "__dataclass_fields__") else partial
            task_store.add_partial_result(task_id, partial_dict, completed, total)
        except Exception:
            logger.exception("Failed to store partial result for task %s", task_id)

        a = auditor_ref.get("auditor")
        if a and getattr(a, "api", None):
            task_store.update_rate_limit(
                task_id,
                a.api.rate_limit_remaining,
                a.api.rate_limit_limit,
                a.api.rate_limit_reset,
            )

    try:
        scan_mode = (
            request.scan_mode.value
            if hasattr(request.scan_mode, "value")
            else str(request.scan_mode)
        )
        # 👇 NEW: extract the scoring profile (Strict / Balanced / Lenient)
        scoring_profile = (
            request.scoring_profile.value
            if hasattr(request.scoring_profile, "value")
            else str(request.scoring_profile)
        )
        cap = (
            request.max_commits_per_repo
            if request.max_commits_per_repo is not None
            else (request.max_commits or _settings.default_commit_cap)
        )

        auditor = CommitAuditor(
            threshold_hours=request.threshold_hours,
            scan_mode=scan_mode,
            max_commits_per_repo=cap,
            include_forks=request.include_forks,
            github_token=request.github_token or _settings.github_token,
            max_commits=request.max_commits or _settings.max_commits,
            allow_local_repos=_settings.allow_local_repos,
            on_repo_complete=on_repo_complete,
            should_cancel=lambda: task_store.is_cancelled(task_id),
            scoring_profile=scoring_profile,  # 👈 NEW
        )
        auditor_ref["auditor"] = auditor

        report = auditor.audit_repository(request.repo_url, progress=on_progress)

        task_store.update_rate_limit(
            task_id,
            auditor.api.rate_limit_remaining,
            auditor.api.rate_limit_limit,
            auditor.api.rate_limit_reset,
        )
    except AuditCancelledError as exc:
        logger.info("Audit %s cancelled: %s", task_id, exc)
        task_store.mark_failed(task_id, "Audit cancelled by user.")
        return
    except GitHubRateLimitError as exc:
        logger.warning("Audit %s rate limited: %s", task_id, exc)
        task_store.mark_failed(
            task_id,
            "GitHub API rate limit exceeded. Add a Personal Access Token or try again later.",
        )
        return
    except AuditError as exc:
        logger.warning("Audit %s failed: %s", task_id, exc)
        task_store.mark_failed(task_id, str(exc))
        return
    except Exception:
        logger.exception("Unexpected error in audit %s", task_id)
        task_store.mark_failed(
            task_id, "Unexpected server error while auditing the repository."
        )
        return

    if task_store.is_cancelled(task_id):
        return

    task_store.mark_completed(task_id, report.to_dict())


@router.post(
    "/audit",
    response_model=AuditAccepted,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Submit a repository or profile for auditing",
)
async def start_audit(
    payload: AuditRequest,
    background_tasks: BackgroundTasks,
) -> AuditAccepted:
    task_id = uuid.uuid4().hex
    task_store.create(task_id, payload.model_dump(exclude={"github_token"}))
    background_tasks.add_task(_run_audit, task_id, payload)

    return AuditAccepted(
        task_id=task_id,
        status=TaskStatus.QUEUED,
        message="Audit queued. Poll /api/audit/{task_id} for progress.",
    )


@router.get(
    "/audit/{task_id}",
    response_model=AuditTaskOut,
    summary="Poll the status, progressive results, and result of an audit",
    responses={404: {"description": "Task not found or expired"}},
)
def get_audit(task_id: str) -> AuditTaskOut:
    state = task_store.get(task_id)
    if state is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Audit task not found or expired.",
        )
    return AuditTaskOut(**asdict(state))


@router.post(
    "/audit/{task_id}/cancel",
    summary="Cancel a running or queued audit",
    responses={404: {"description": "Task not found or expired"}},
)
def cancel_audit(task_id: str) -> dict[str, Any]:
    state = task_store.get(task_id)
    if state is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Audit task not found or expired.",
        )
    if state.status not in (TaskStatus.QUEUED.value, TaskStatus.RUNNING.value):
        return {
            "task_id": task_id,
            "status": state.status,
            "cancelled": False,
        }
    cancelled = task_store.cancel(task_id)
    return {
        "task_id": task_id,
        "status": TaskStatus.FAILED.value if cancelled else state.status,
        "cancelled": cancelled,
    }


@router.get(
    "/audit/{task_id}/result",
    summary="Fetch only the final report (409 until completed)",
)
def get_audit_result(task_id: str) -> dict[str, Any]:
    state = task_store.get(task_id)
    if state is None:
        raise HTTPException(status_code=404, detail="Audit task not found or expired.")
    if state.status == TaskStatus.FAILED.value:
        raise HTTPException(status_code=422, detail=state.error or "Audit failed.")
    if state.status != TaskStatus.COMPLETED.value or state.result is None:
        raise HTTPException(
            status_code=409,
            detail=f"Audit is not finished yet (status: {state.status}).",
        )
    return state.result


@router.get(
    "/rate-limit",
    response_model=RateLimitOut,
    summary="Fetch current GitHub API rate limit (60 unauth / 5000 with token)",
    tags=["system"],
)
def get_rate_limit(token: str | None = None) -> RateLimitOut:
    tok = (token or _settings.github_token or "").strip()
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "CommitAuditor/1.0",
    }
    if tok:
        headers["Authorization"] = f"Bearer {tok}"

    try:
        res = requests.get(
            "https://api.github.com/rate_limit",
            headers=headers,
            timeout=6,
        )
        if res.status_code == 401 and tok:
            return RateLimitOut(remaining=0, limit=60, reset=None, authenticated=False)
        if res.ok:
            data = res.json()
            core = (data.get("resources") or {}).get("core") or {}
            return RateLimitOut(
                remaining=int(core.get("remaining", 0)),
                limit=int(core.get("limit", 5000 if tok else 60)),
                reset=core.get("reset"),
                authenticated=bool(tok),
            )
    except Exception:
        pass

    return RateLimitOut(
        remaining=0,
        limit=5000 if tok else 60,
        reset=None,
        authenticated=bool(tok),
    )