from __future__ import annotations

from datetime import datetime
from enum import Enum

from pydantic import BaseModel, Field, field_validator


class ScanMode(str, Enum):
    QUICK = "quick"
    DEEP = "deep"


class ScoringProfileEnum(str, Enum):
    STRICT = "strict"
    BALANCED = "balanced"
    LENIENT = "lenient"


class AuditRequest(BaseModel):
    repo_url: str = Field(..., min_length=1, max_length=2048)
    threshold_hours: float = Field(1.0, ge=0.0, le=8760.0)
    max_commits: int | None = Field(None, ge=1, le=500_000)

    scan_mode: ScanMode = Field(ScanMode.QUICK)
    max_commits_per_repo: int | None = Field(100, ge=1, le=1000)
    include_forks: bool = False
    scoring_profile: ScoringProfileEnum = Field(ScoringProfileEnum.BALANCED)
    github_token: str | None = Field(None, exclude=True, repr=False)

    @field_validator("repo_url")
    @classmethod
    def _strip_url(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("repo_url must not be empty")
        return value


class ScoreFactorOut(BaseModel):
    key: str
    label: str
    raw_count: int = 0
    weight: float = 0.0
    points: float = 0.0
    detail: str | None = None
    corroboration: float = 0.0


class ScoreBreakdownOut(BaseModel):
    profile: str = "balanced"
    total_commits: int = 0
    calculated_score: float = 0.0
    final_score: float = 0.0
    collaborative: bool = False
    dampening_applied: str | None = None
    cap_applied: float | None = None
    capped_commits: int = 0
    corroboration_points: float = 0.0
    corroboration_breakdown: dict[str, float] = Field(default_factory=dict)
    factors: list[ScoreFactorOut] = Field(default_factory=list)
    note: str | None = None
    suspicious_threshold: float = 8.0
    fraudulent_threshold: float = 25.0
    per_commit_cap: float = 60.0
    # Severity-index fields
    affected_commits: int = 0
    affected_ratio: float = 0.0
    scorable_commits: int = 0
    high_signal_commits: int = 0
    high_signal_ratio: float = 0.0
    total_normalized_severity: float = 0.0
    severity_density: float = 0.0
    raw_dampened_score: float = 0.0
    corroboration_multiplier: float = 1.0
    guardrail_applied: str | None = None
    low_signal_excluded: int = 0
    bot_skipped: int = 0
    raw_weighted_points: float = 0.0


class CommitScoreBreakdownOut(BaseModel):
    total_points: float = 0.0
    base_points: float = 0.0
    corroboration_points: float = 0.0
    capped: bool = False
    contributions: dict[str, float] = Field(default_factory=dict)
    corroboration: dict[str, float] = Field(default_factory=dict)
    skipped_reason: str | None = None
    has_high_signal: bool = False
    is_low_signal_only: bool = False
    is_docs_only: bool = False
    is_bulk_upload: bool = False


class SuspiciousCommitOut(BaseModel):
    commit_hash: str
    short_hash: str
    repo_name: str
    author: str
    author_email: str = ""
    committer: str = ""
    committer_email: str = ""
    author_date: datetime
    committer_date: datetime
    time_gap_hours: float
    message: str
    is_duplicate: bool = False
    is_email_mismatch: bool = False
    is_author_committer_mismatch: bool = False
    is_external_email: bool = False
    is_bot_email: bool = False
    is_bot_commit: bool = False
    is_burst: bool = False
    is_backdated: bool = False
    is_empty: bool = False
    is_date_manipulated: bool = False
    is_bulk_backdated: bool = False
    is_chronology_jump: bool = False
    is_predates_repo: bool = False
    date_manip_signals: list[str] = Field(default_factory=list)
    score_points: float = 0.0
    score_breakdown: CommitScoreBreakdownOut | None = None


class RepoAuditPartialOut(BaseModel):
    repo_name: str
    repo_url: str
    total_commits: int
    suspicious_commits: int
    fraud_score: float
    verdict: str
    suspicious_details: list[SuspiciousCommitOut] = Field(default_factory=list)
    gap_distribution: dict[str, int] = Field(default_factory=dict)
    email_mismatches: int = 0
    author_committer_email_mismatches: int = 0
    external_email_commits: int = 0
    bot_email_commits: int = 0
    bot_commits: int = 0
    burst_commits: int = 0
    duplicate_commits: int = 0
    truncated: bool = False
    error: str | None = None
    scan_mode: str = "quick"
    first_commit_date: datetime | None = None
    last_commit_date: datetime | None = None
    distinct_authors: int = 0
    collaborative: bool = False
    score_breakdown: ScoreBreakdownOut | None = None
    date_manipulation_commits: int = 0
    bulk_backdated_commits: int = 0
    chronology_jumps: int = 0
    scoring_profile: str = "balanced"
    has_high_signal: bool = False


class AuditReportOut(BaseModel):
    repo_url: str
    repo_name: str
    default_branch: str | None
    total_commits: int
    suspicious_commits: int
    fraud_score: float
    verdict: str
    threshold_hours: float
    suspicious_details: list[SuspiciousCommitOut]
    gap_distribution: dict[str, int]
    first_commit_date: datetime | None
    last_commit_date: datetime | None
    scanned_commits: int
    truncated: bool
    duration_seconds: float
    scanned_repositories: list[str]
    email_mismatches: int
    author_committer_email_mismatches: int = 0
    external_email_commits: int = 0
    bot_email_commits: int = 0
    bot_commits: int = 0
    burst_commits: int
    duplicate_commits: int
    distinct_authors: int = 0
    collaborative: bool = False
    avatar_url: str | None = None
    owner_login: str | None = None
    owner_name: str | None = None
    score_breakdown: ScoreBreakdownOut | None = None
    date_manipulation_commits: int = 0
    bulk_backdated_commits: int = 0
    chronology_jumps: int = 0
    scoring_profile: str = "balanced"
    has_high_signal: bool = False
    scan_mode: str = "quick"   


class TaskStatus(str, Enum):
    QUEUED = "queued"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"


class AuditAccepted(BaseModel):
    task_id: str
    status: TaskStatus
    message: str


class AuditTaskOut(BaseModel):
    task_id: str
    status: TaskStatus
    progress: float = Field(ge=0.0, le=1.0)
    message: str | None = None
    result: AuditReportOut | None = None
    error: str | None = None
    created_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None

    partial_results: list[RepoAuditPartialOut] = Field(default_factory=list)
    completed_repos: int = 0
    total_repos: int = 0
    rate_limit_remaining: int | None = None
    rate_limit_limit: int | None = None
    rate_limit_reset: int | None = None


class HealthOut(BaseModel):
    status: str
    version: str
    timestamp: datetime


class RateLimitOut(BaseModel):
    remaining: int
    limit: int
    reset: int | None = None
    authenticated: bool = False