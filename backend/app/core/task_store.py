from __future__ import annotations

import threading
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta, timezone
from typing import Any


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


@dataclass
class TaskState:
    task_id: str
    status: str = "queued"
    progress: float = 0.0
    message: str | None = None
    request: dict[str, Any] = field(default_factory=dict)
    result: dict[str, Any] | None = None
    error: str | None = None
    created_at: datetime = field(default_factory=_utcnow)
    started_at: datetime | None = None
    finished_at: datetime | None = None

    partial_results: list[dict[str, Any]] = field(default_factory=list)
    completed_repos: int = 0
    total_repos: int = 0
    rate_limit_remaining: int | None = None
    rate_limit_limit: int | None = None
    rate_limit_reset: int | None = None


class TaskStore:
    def __init__(self, ttl_seconds: int = 3600) -> None:
        self._tasks: dict[str, TaskState] = {}
        self._cancel_events: dict[str, threading.Event] = {}
        self._lock = threading.Lock()
        self._ttl = timedelta(seconds=ttl_seconds)

    def create(self, task_id: str, request: dict[str, Any]) -> TaskState:
        with self._lock:
            self._purge_expired_locked()
            state = TaskState(task_id=task_id, request=request)
            self._tasks[task_id] = state
            self._cancel_events[task_id] = threading.Event()
            return replace(state)

    def get(self, task_id: str) -> TaskState | None:
        with self._lock:
            state = self._tasks.get(task_id)
            return replace(state) if state else None

    def update(self, task_id: str, **fields: Any) -> TaskState | None:
        with self._lock:
            state = self._tasks.get(task_id)
            if state is None:
                return None
            for key, value in fields.items():
                setattr(state, key, value)
            return replace(state)

    def add_partial_result(
        self, task_id: str, partial: dict[str, Any], completed: int, total: int
    ) -> TaskState | None:
        with self._lock:
            state = self._tasks.get(task_id)
            if state is None:
                return None
            state.partial_results.append(partial)
            state.completed_repos = completed
            state.total_repos = total
            return replace(state)

    def update_rate_limit(
        self,
        task_id: str,
        remaining: int | None,
        limit: int | None,
        reset: int | None,
    ) -> TaskState | None:
        with self._lock:
            state = self._tasks.get(task_id)
            if state is None:
                return None
            state.rate_limit_remaining = remaining
            state.rate_limit_limit = limit
            state.rate_limit_reset = reset
            return replace(state)

    def mark_running(self, task_id: str) -> TaskState | None:
        return self.update(
            task_id,
            status="running",
            progress=0.05,
            message="Audit started…",
            started_at=_utcnow(),
        )

    def mark_completed(self, task_id: str, result: dict[str, Any]) -> TaskState | None:
        return self.update(
            task_id,
            status="completed",
            progress=1.0,
            message="Audit complete.",
            result=result,
            finished_at=_utcnow(),
        )

    def mark_failed(self, task_id: str, error: str) -> TaskState | None:
        return self.update(
            task_id,
            status="failed",
            message="Audit failed.",
            error=error,
            finished_at=_utcnow(),
        )

    def cancel(self, task_id: str) -> bool:
        with self._lock:
            state = self._tasks.get(task_id)
            event = self._cancel_events.get(task_id)
            if state is None:
                return False
            if event is not None:
                event.set()
            if state.status not in ("queued", "running"):
                return False
            state.status = "failed"
            state.message = "Audit cancelled."
            state.error = "Audit cancelled by user."
            state.finished_at = _utcnow()
            return True

    def is_cancelled(self, task_id: str) -> bool:
        with self._lock:
            event = self._cancel_events.get(task_id)
            return bool(event and event.is_set())

    def _purge_expired_locked(self) -> None:
        cutoff = _utcnow() - self._ttl
        stale = [
            task_id
            for task_id, state in self._tasks.items()
            if state.finished_at is not None and state.finished_at < cutoff
        ]
        for task_id in stale:
            self._tasks.pop(task_id, None)
            self._cancel_events.pop(task_id, None)