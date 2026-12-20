"""Core commit-auditing logic — real vs botted/fake commits."""

from __future__ import annotations

import hashlib
import os
import re
import shutil
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import asdict, dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, Optional

from git import GitCommandError, InvalidGitRepositoryError, Repo
from git.exc import GitCommandNotFound

from app.core.config import get_settings
from app.core.github_api import (
    EmptyRepoAPIError,
    GitHubAPIClient,
    GitHubAPIError,
    GitHubRateLimitError,
)
from app.core.scoring import (
    CommitScoreBreakdown,
    ScoringConfig,
    ScoringProfile,
    classify_verdict,
    get_scoring_config,
    score_commit,
)
from app.core.score_breakdown import ScoreBreakdown, compute_score_breakdown


class AuditError(Exception):
    pass


class EmptyRepositoryError(AuditError):
    pass


class AuditCancelledError(AuditError):
    """Raised when an audit is cancelled by the user."""


ProgressCallback = Callable[[float, str], None]
_SAFE_PROTOCOLS = ("https://", "http://", "git://", "ssh://", "git@")

_IGNORED_EXTENSIONS = (
    ".lock", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".pdf",
    ".min.js", ".min.css", ".map", ".zip", ".tar", ".gz",
)
_IGNORED_FILENAMES = {
    "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "poetry.lock",
    "Cargo.lock", "composer.lock", "Gemfile.lock",
}

_BOT_EMAIL_RE = re.compile(
    r"(gogreen|contrib|bot|fake|dummy|spam|test@test|example\.com|noreply@anthropic)",
    re.IGNORECASE,
)
_NOREPLY_RE = re.compile(
    r"^(?:\d+\+)?([a-zA-Z0-9-]+)@users\.noreply\.github\.com$",
    re.IGNORECASE,
)
_BOT_NAME_RE = re.compile(
    r"(\[bot\]|dependabot|github-actions|renovate|greenkeeper|travis-ci|bot\b)",
    re.IGNORECASE,
)

_REPO_RESULT_CACHE: dict[tuple, tuple[float, "RepoAuditPartial"]] = {}
_REPO_RESULT_LOCK = threading.Lock()


def _parse_iso(dt_str: str | None) -> datetime | None:
    if not dt_str:
        return None
    try:
        return datetime.fromisoformat(dt_str.replace("Z", "+00:00"))
    except Exception:
        return None


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _normalize_name(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


def _author_key(name: str, email: str) -> str:
    n = _normalize_name(name)
    if n:
        return f"n:{n}"
    e = (email or "").strip().lower()
    return f"e:{e}"


def _is_ignored_path(path: str) -> bool:
    p = path.replace("\\", "/").lower()
    name = p.rsplit("/", 1)[-1]
    if name in _IGNORED_FILENAMES:
        return True
    return any(p.endswith(ext) for ext in _IGNORED_EXTENSIONS)


_DOC_EXTENSIONS = (".md", ".markdown", ".rst", ".txt", ".adoc")
_DOC_FILENAME_PREFIXES = (
    "readme", "changelog", "license", "contributing", "authors", "notice", "code_of_conduct",
)
_DOC_DIRS = (
    "docs/", "doc/", "documentation/", "images/", "img/", "screenshots/",
    "assets/images/", "static/images/",
)


def is_docs_or_asset_path(path: str) -> bool:
    p = (path or "").replace("\\", "/").lower()
    name = p.rsplit("/", 1)[-1]
    if name.startswith(_DOC_FILENAME_PREFIXES):
        return True
    if any(p.endswith(ext) for ext in _DOC_EXTENSIONS):
        return True
    if any(d in p for d in _DOC_DIRS):
        return True
    return False


def is_bulk_upload_message(message: str) -> bool:
    m = (message or "").strip().lower()
    return "add files via upload" in m


def is_bot_identity(name: str, email: str) -> bool:
    n = name or ""
    e = email or ""
    if _BOT_NAME_RE.search(n) or _BOT_NAME_RE.search(e):
        return True
    if _BOT_EMAIL_RE.search(e):
        return True
    if "[bot]" in e.lower():
        return True
    return False


def analyze_email_mismatch(
    author_email: str,
    committer_email: str,
    author_name: str,
    committer_name: str,
    owner_username: str,
    owner_name: str,
    public_email: Optional[str],
    known_emails: set[str],
) -> dict:
    ae = (author_email or "").strip().lower()
    ce = (committer_email or "").strip().lower()
    an = author_name or ""
    cn = committer_name or ""

    is_bot = is_bot_identity(an, ae) or is_bot_identity(cn, ce)
    is_bot_email = bool(is_bot or _BOT_EMAIL_RE.search(ae or ""))

    is_github_committer = bool(
        ce == "noreply@github.com"
        or cn.strip().lower() in ("github", "github web flow", "web-flow")
    )

    if is_bot:
        return {
            "is_author_committer_mismatch": False,
            "is_external_email": False,
            "is_bot_email": True,
            "is_mismatch": False,
        }

    is_ac_diff = bool(ae and ce and ae != ce and not is_github_committer)

    is_external = False
    ref_emails: set[str] = set()
    if public_email:
        ref_emails.add(public_email.lower())
    for e in known_emails or set():
        if e:
            ref_emails.add(e.lower())
    if ref_emails and ae:
        if ae not in ref_emails:
            noreply_ok = False
            m = _NOREPLY_RE.match(ae)
            if m and owner_username:
                if (m.group(1) or "").lower() == owner_username.lower():
                    noreply_ok = True
            if not noreply_ok:
                is_external = True

    is_mismatch = bool(is_ac_diff or is_external)

    return {
        "is_author_committer_mismatch": is_ac_diff,
        "is_external_email": is_external,
        "is_bot_email": is_bot_email,
        "is_mismatch": is_mismatch,
    }


def is_noreply_allowlisted(email: str, owner_username: str) -> bool:
    e = (email or "").strip().lower()
    if not e:
        return False
    if e == "noreply@github.com":
        return True
    m = _NOREPLY_RE.match(e)
    if not m:
        return False
    username = (m.group(1) or "").lower()
    if not username:
        return True
    if owner_username and username == owner_username.lower():
        return True
    if username in ("dependabot", "renovate", "github-actions", "greenkeeper"):
        return True
    return False


def get_commit_patch_info(commit) -> tuple[Optional[str], int, bool, bool, bool]:
    """Returns (patch_hash, changed_lines, is_empty, is_docs_only, is_bulk_upload)."""
    if not commit.parents:
        return None, 0, False, False, False
    if len(commit.parents) > 1:
        return None, 0, False, False, False
    parent = commit.parents[0]
    try:
        if commit.tree.hexsha == parent.tree.hexsha:
            return None, 0, True, False, False
    except Exception:
        pass
    try:
        diffs = parent.diff(commit, create_patch=True)
        meaningful_lines: list[str] = []
        non_doc_files: list[str] = []
        doc_files: list[str] = []
        file_count = 0

        for diff in diffs:
            a_path = getattr(diff, "a_path", None) or ""
            b_path = getattr(diff, "b_path", None) or ""
            file_count += 1
            if _is_ignored_path(a_path) or _is_ignored_path(b_path):
                continue

            path_to_check = b_path or a_path
            if is_docs_or_asset_path(path_to_check):
                doc_files.append(path_to_check)
            else:
                non_doc_files.append(path_to_check)

            if not diff.diff:
                continue
            raw = diff.diff.decode("utf-8", errors="ignore")
            for line in raw.splitlines():
                if line.startswith(("+++", "---", "@@", "diff --git", "index ")):
                    continue
                if line.startswith(("+", "-")):
                    content = line[1:].strip()
                    if not content:
                        continue
                    meaningful_lines.append(line[0] + content)

        is_docs_only = len(non_doc_files) == 0 and len(doc_files) > 0
        is_bulk_upload = is_bulk_upload_message(commit.message or "") or (
            file_count >= 5 and len(meaningful_lines) <= 10
        )

        if not meaningful_lines:
            return None, 0, True, is_docs_only, is_bulk_upload

        normalized = "\n".join(meaningful_lines).encode("utf-8")
        return (
            hashlib.sha256(normalized).hexdigest(),
            len(meaningful_lines),
            False,
            is_docs_only,
            is_bulk_upload,
        )
    except Exception:
        return None, 0, False, False, False


def detect_burst_indices(
    datetimes: list[datetime],
    window_minutes: int = 10,
    threshold: int = 15,
) -> set[int]:
    if not datetimes:
        return set()
    indexed = sorted(
        ((i, _ensure_utc(dt)) for i, dt in enumerate(datetimes)),
        key=lambda x: x[1],
    )
    burst: set[int] = set()
    window = timedelta(minutes=window_minutes)
    for i, (_, start) in enumerate(indexed):
        end = start + window
        group = []
        for j in range(i, len(indexed)):
            idx2, dt2 = indexed[j]
            if dt2 <= end:
                group.append(idx2)
            else:
                break
        if len(group) >= threshold:
            burst.update(group)
    return burst


def detect_date_manipulation(
    records: list[dict],
    repo_created_at: datetime | None,
    repo_pushed_at: datetime | None,
    threshold_hours: float,
    burst_window_minutes: int = 10,
    burst_min_backdated: int = 3,
    fresh_repo_days: int = 30,
    old_commit_days: int = 90,
    is_fork: bool = False,
    now_utc: datetime | None = None,
) -> dict[int, dict]:
    """Distinguish routine timestamp offsets from deliberate date manipulation.

    Forks and imported repos (where the majority of commits predate creation)
    are exempt from PREDATES REPO to avoid false positives on legitimate history.
    """
    if now_utc is None:
        now_utc = datetime.now(timezone.utc)
    repo_created_utc = _ensure_utc(repo_created_at) if repo_created_at else None
    threshold_h = float(threshold_hours)

    fresh_repo = False
    if repo_created_utc is not None:
        repo_age_days = (now_utc - repo_created_utc).total_seconds() / 86400.0
        fresh_repo = 0 <= repo_age_days <= fresh_repo_days

    # --- Determine if PREDATES REPO should be suppressed ---
    non_merge_pre = [
        (_ensure_utc(records[i]["authored"]), _ensure_utc(records[i]["committed"]))
        for i in range(len(records))
        if not records[i].get("is_merge")
    ]
    is_likely_imported = is_fork
    if not is_likely_imported and repo_created_utc is not None and non_merge_pre:
        predating = sum(
            1 for authored, _ in non_merge_pre
            if authored < repo_created_utc - timedelta(hours=24)
        )
        if predating > len(non_merge_pre) * 0.5:
            is_likely_imported = True

    result: dict[int, dict] = {
        i: {
            "is_backdated": False,
            "is_date_manipulated": False,
            "is_bulk_backdated": False,
            "is_chronology_jump": False,
            "is_predates_repo": False,
            "is_author_after_committer": False,
            "signals": [],
        }
        for i in range(len(records))
    }

    non_merge = [
        (i, _ensure_utc(records[i]["authored"]), _ensure_utc(records[i]["committed"]))
        for i in range(len(records))
        if not records[i].get("is_merge")
    ]

    # Bulk backdating
    sorted_by_committed = sorted(non_merge, key=lambda x: x[2])
    window = timedelta(minutes=burst_window_minutes)

    for i, (idx_i, authored_i, committed_i) in enumerate(sorted_by_committed):
        group: list[tuple[int, datetime, datetime, float]] = []
        for j in range(i, len(sorted_by_committed)):
            idx_j, authored_j, committed_j = sorted_by_committed[j]
            if committed_j - committed_i <= window:
                gap_j = (committed_j - authored_j).total_seconds() / 3600.0
                group.append((idx_j, authored_j, committed_j, gap_j))
            else:
                break
        if len(group) < burst_min_backdated:
            continue
        backdated_group = [g for g in group if abs(g[3]) > threshold_h]
        if len(backdated_group) < burst_min_backdated:
            continue
        authored_times = [g[1] for g in backdated_group]
        authored_span_hours = (
            (max(authored_times) - min(authored_times)).total_seconds() / 3600.0
        )
        if authored_span_hours >= 24:
            for idx_g, _, _, _ in backdated_group:
                result[idx_g]["is_bulk_backdated"] = True
                if "bulk_backdated" not in result[idx_g]["signals"]:
                    result[idx_g]["signals"].append("bulk_backdated")

    # Chronology jumps
    for i in range(len(records) - 1):
        if records[i].get("is_merge") or records[i + 1].get("is_merge"):
            continue
        authored_i = _ensure_utc(records[i]["authored"])
        authored_next = _ensure_utc(records[i + 1]["authored"])
        backward_hours = (authored_next - authored_i).total_seconds() / 3600.0
        if backward_hours > max(1.0, threshold_h):
            result[i]["is_chronology_jump"] = True
            if "chronology_jump" not in result[i]["signals"]:
                result[i]["signals"].append("chronology_jump")

    # Per-commit hard signals
    for idx, authored, committed in non_merge:
        gap_hours = (committed - authored).total_seconds() / 3600.0

        is_backdated = abs(gap_hours) > threshold_h
        result[idx]["is_backdated"] = is_backdated

        # PREDATES REPO only fires on genuinely fresh repos — forks/imports are exempt
        if repo_created_utc is not None and not is_likely_imported:
            if authored < repo_created_utc - timedelta(hours=24):
                result[idx]["is_predates_repo"] = True
                if "predates_repo" not in result[idx]["signals"]:
                    result[idx]["signals"].append("predates_repo")
            if committed < repo_created_utc - timedelta(hours=24):
                result[idx]["is_predates_repo"] = True
                if "predates_repo" not in result[idx]["signals"]:
                    result[idx]["signals"].append("predates_repo")

        if gap_hours < -max(1.0, threshold_h):
            result[idx]["is_author_after_committer"] = True
            if "author_after_committer" not in result[idx]["signals"]:
                result[idx]["signals"].append("author_after_committer")

        if fresh_repo:
            authored_age_days = (now_utc - authored).total_seconds() / 86400.0
            if authored_age_days > old_commit_days and is_backdated:
                if "fresh_repo_old_commit" not in result[idx]["signals"]:
                    result[idx]["signals"].append("fresh_repo_old_commit")

    # Final manipulation determination
    for idx in result:
        signals = result[idx]["signals"]
        strong = {
            "predates_repo",
            "author_after_committer",
            "bulk_backdated",
            "chronology_jump",
            "fresh_repo_old_commit",
        }
        if any(s in strong for s in signals):
            result[idx]["is_date_manipulated"] = True

    return result


@dataclass(frozen=True)
class SuspiciousCommit:
    commit_hash: str
    short_hash: str
    repo_name: str
    author: str
    author_email: str
    committer: str = ""
    committer_email: str = ""
    author_date: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    committer_date: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    time_gap_hours: float = 0.0
    message: str = ""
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
    date_manip_signals: tuple[str, ...] = ()
    score_points: float = 0.0
    score_breakdown: CommitScoreBreakdown | None = None


@dataclass
class RepoAuditPartial:
    repo_name: str
    repo_url: str
    total_commits: int
    suspicious_commits: int
    fraud_score: float
    verdict: str
    suspicious_details: list[SuspiciousCommit] = field(default_factory=list)
    gap_distribution: dict[str, int] = field(default_factory=dict)
    email_mismatches: int = 0
    author_committer_email_mismatches: int = 0
    external_email_commits: int = 0
    bot_email_commits: int = 0
    bot_commits: int = 0
    burst_commits: int = 0
    duplicate_commits: int = 0
    date_manipulation_commits: int = 0
    bulk_backdated_commits: int = 0
    chronology_jumps: int = 0
    truncated: bool = False
    error: str | None = None
    scan_mode: str = "quick"
    first_commit_date: datetime | None = None
    last_commit_date: datetime | None = None
    distinct_authors: int = 0
    collaborative: bool = False
    score_breakdown: ScoreBreakdown | None = None
    scoring_profile: str = "balanced"
    has_high_signal: bool = False


@dataclass
class AuditReport:
    repo_url: str
    repo_name: str
    default_branch: str | None
    total_commits: int
    suspicious_commits: int
    fraud_score: float
    verdict: str
    threshold_hours: float
    suspicious_details: list[SuspiciousCommit] = field(default_factory=list)
    gap_distribution: dict[str, int] = field(default_factory=dict)
    first_commit_date: datetime | None = None
    last_commit_date: datetime | None = None
    scanned_commits: int = 0
    truncated: bool = False
    duration_seconds: float = 0.0
    scanned_repositories: list[str] = field(default_factory=list)
    email_mismatches: int = 0
    author_committer_email_mismatches: int = 0
    external_email_commits: int = 0
    bot_email_commits: int = 0
    bot_commits: int = 0
    burst_commits: int = 0
    duplicate_commits: int = 0
    date_manipulation_commits: int = 0
    bulk_backdated_commits: int = 0
    chronology_jumps: int = 0
    distinct_authors: int = 0
    collaborative: bool = False
    avatar_url: str | None = None
    owner_login: str | None = None
    owner_name: str | None = None
    score_breakdown: ScoreBreakdown | None = None
    scoring_profile: str = "balanced"
    has_high_signal: bool = False
    scan_mode: str = "quick"

    def to_dict(self) -> dict:
        return asdict(self)


class CommitAuditor:
    FRAUDULENT_RATIO = 25.0
    SUSPICIOUS_RATIO = 8.0

    GAP_BUCKETS = (
        ("1-10h", 10.0),
        ("10-50h", 50.0),
        ("50-100h", 100.0),
        ("100h+", None),
    )

    def __init__(
        self,
        threshold_hours: float = 1.0,
        *,
        scan_mode: str = "quick",
        max_commits_per_repo: int | None = None,
        include_forks: bool = False,
        github_token: str | None = None,
        max_commits: int | None = None,
        allow_local_repos: bool = False,
        on_repo_complete: Callable[[RepoAuditPartial, int, int], None] | None = None,
        should_cancel: Callable[[], bool] | None = None,
        scoring_profile: str = "balanced",
        api_client: GitHubAPIClient | None = None,
    ) -> None:
        if threshold_hours < 0:
            raise ValueError("threshold_hours must be >= 0")
        self.threshold_hours = float(threshold_hours)
        self.scan_mode = scan_mode if scan_mode in ("quick", "deep") else "quick"
        self.include_forks = include_forks
        self.max_commits = max_commits
        self.allow_local_repos = allow_local_repos
        self.on_repo_complete = on_repo_complete
        self.should_cancel = should_cancel

        self.scoring_profile = (
            scoring_profile
            if scoring_profile in ("strict", "balanced", "lenient")
            else "balanced"
        )
        self.scoring_config: ScoringConfig = get_scoring_config(self.scoring_profile)

        settings = get_settings()
        self.max_commits_per_repo = (
            max_commits_per_repo
            if max_commits_per_repo is not None
            else settings.default_commit_cap
        )
        self.max_concurrent_repos = settings.max_concurrent_repos
        self.result_cache_ttl = settings.repo_result_cache_ttl_seconds
        self.max_profile_repos = settings.max_profile_repos

        self.api = api_client or GitHubAPIClient(
            github_token or settings.github_token,
            ttl_seconds=settings.github_cache_ttl_seconds,
        )

    def _check_cancel(self) -> None:
        if self.should_cancel and self.should_cancel():
            raise AuditCancelledError("Audit cancelled by user.")

    # -- GitHub metadata helpers -------------------------------------------- #

    def _fetch_user_info(self, username: str) -> dict:
        self._check_cancel()
        try:
            data = self.api.get_json(f"/users/{username}")
            return {
                "avatar_url": data.get("avatar_url") or f"https://github.com/{username}.png",
                "login": data.get("login", username),
                "name": data.get("name") or data.get("login", username),
                "email": data.get("email"),
            }
        except GitHubRateLimitError:
            raise
        except GitHubAPIError:
            pass
        return {
            "avatar_url": f"https://github.com/{username}.png",
            "login": username,
            "name": username,
            "email": None,
        }

    def _fetch_repo_info(self, owner: str, repo: str) -> dict:
        self._check_cancel()
        try:
            data = self.api.get_json(f"/repos/{owner}/{repo}")
            owner_data = data.get("owner") or {}
            return {
                "avatar_url": owner_data.get("avatar_url") or f"https://github.com/{owner}.png",
                "login": owner_data.get("login", owner),
                "name": owner_data.get("login", owner),
                "created_at": _parse_iso(data.get("created_at")),
                "pushed_at": _parse_iso(data.get("pushed_at")),
                "default_branch": data.get("default_branch"),
                "size": data.get("size", 0),
                "fork": bool(data.get("fork", False)),
            }
        except GitHubRateLimitError:
            raise
        except GitHubAPIError:
            return {
                "avatar_url": f"https://github.com/{owner}.png",
                "login": owner,
                "name": owner,
                "created_at": None,
                "pushed_at": None,
                "default_branch": None,
                "size": None,
                "fork": False,
            }

    def _fetch_known_emails(self, username: str) -> set[str]:
        self._check_cancel()
        emails: set[str] = set()
        try:
            events = self.api.get_json(
                f"/users/{username}/events/public", params={"per_page": 100}
            )
            for event in events or []:
                if event.get("type") != "PushEvent":
                    continue
                payload = event.get("payload") or {}
                for c in payload.get("commits") or []:
                    email = ((c.get("author") or {}).get("email") or "").strip().lower()
                    if email:
                        emails.add(email)
        except GitHubRateLimitError:
            raise
        except GitHubAPIError:
            pass
        return emails

    # -- caching helpers ----------------------------------------------------- #

    def _cache_key(self, repo_full: str, username: str) -> tuple:
        return (
            self.api.token_fp,
            repo_full.lower(),
            self.scan_mode,
            self.max_commits_per_repo,
            round(self.threshold_hours, 4),
            (username or "").lower(),
            self.scoring_profile,
        )

    def _get_cached_partial(self, repo_full: str, username: str) -> RepoAuditPartial | None:
        key = self._cache_key(repo_full, username)
        with _REPO_RESULT_LOCK:
            item = _REPO_RESULT_CACHE.get(key)
        if item and item[0] > time.time():
            return item[1]
        return None

    def _set_cached_partial(self, repo_full: str, username: str, partial: RepoAuditPartial) -> None:
        if not partial or partial.error:
            return
        key = self._cache_key(repo_full, username)
        with _REPO_RESULT_LOCK:
            _REPO_RESULT_CACHE[key] = (time.time() + self.result_cache_ttl, partial)

    # -- public audit API ---------------------------------------------------- #

    def audit_repository(
        self,
        repo_url: str,
        progress: ProgressCallback | None = None,
    ) -> AuditReport:
        self._check_cancel()
        source = (repo_url or "").strip()
        if not source:
            raise AuditError("Repository URL must not be empty.")

        m_prof = re.match(r"^https?://github\.com/([^/]+)/?$", source)
        if m_prof:
            self._check_cancel()
            return self.audit_profile(m_prof.group(1), source, progress)

        started = time.perf_counter()
        self._validate_source(source)
        self._notify(progress, 0.02, "Fetching repository metadata…")

        if self._is_local_source(source):
            self._check_cancel()
            repo = self._open_local(source)
            try:
                return self._analyze(
                    repo, source, started, progress,
                    max_commits=self.max_commits_per_repo,
                )
            finally:
                repo.close()

        m_repo = re.match(
            r"^https?://github\.com/([^/]+)/([^/]+?)(?:\.git)?/?$", source
        )
        if m_repo and self.scan_mode == "quick":
            owner, repo_name = m_repo.group(1), m_repo.group(2)
            return self._audit_single_repo_quick(
                owner, repo_name, source, started, progress
            )

        if m_repo:
            owner, repo_name = m_repo.group(1), m_repo.group(2)
            repo_full = f"{owner}/{repo_name}"
            self._check_cancel()
            try:
                user_info = self._fetch_user_info(owner)
                repo_meta = self._fetch_repo_info(owner, repo_name)
            except GitHubRateLimitError:
                user_info = {
                    "avatar_url": f"https://github.com/{owner}.png",
                    "login": owner, "name": owner, "email": None,
                }
                repo_meta = {
                    "created_at": None, "pushed_at": None,
                    "default_branch": None, "size": None, "fork": False,
                }
            except GitHubAPIError:
                user_info = {
                    "avatar_url": f"https://github.com/{owner}.png",
                    "login": owner, "name": owner, "email": None,
                }
                repo_meta = {}

            self._check_cancel()
            try:
                known_emails = self._fetch_known_emails(owner)
            except (GitHubRateLimitError, GitHubAPIError):
                known_emails = set()

            cached = self._get_cached_partial(repo_full, owner)
            if cached is not None:
                return self._partial_to_report(
                    cached, source, repo_name,
                    repo_meta.get("default_branch"),
                    user_info or {}, started,
                )

            cap = self.max_commits_per_repo
            tmpdir = tempfile.mkdtemp(prefix="commit-auditor-repo-")
            repo = None
            try:
                self._check_cancel()
                dest = Path(tmpdir) / "repo"
                repo = self._clone(source, dest, progress, depth=cap)
                self._check_cancel()
                report = self._analyze(
                    repo, source, started, progress,
                    username=owner,
                    known_emails=known_emails,
                    public_email=(user_info or {}).get("email"),
                    owner_info=user_info,
                    repo_created_at=repo_meta.get("created_at")
                    if isinstance(repo_meta.get("created_at"), datetime) else None,
                    repo_pushed_at=repo_meta.get("pushed_at")
                    if isinstance(repo_meta.get("pushed_at"), datetime) else None,
                    is_fork=bool(repo_meta.get("fork", False)),
                    repo_full_name=repo_full,
                    max_commits=cap,
                )
                report.repo_url = source
                report.repo_name = repo_name
                partial = self._report_to_partial(report, repo_full, self.scan_mode)
                self._set_cached_partial(repo_full, owner, partial)
                return report
            finally:
                if repo is not None:
                    try:
                        repo.close()
                    except Exception:
                        pass
                shutil.rmtree(tmpdir, ignore_errors=True)

        with tempfile.TemporaryDirectory(
            prefix="commit-auditor-", ignore_cleanup_errors=True
        ) as tmpdir:
            self._check_cancel()
            repo = self._clone(
                source, Path(tmpdir) / "repo", progress,
                depth=self.max_commits_per_repo,
            )
            try:
                self._check_cancel()
                return self._analyze(
                    repo, source, started, progress,
                    max_commits=self.max_commits_per_repo,
                )
            finally:
                repo.close()

    def _audit_single_repo_quick(
        self, owner: str, repo_name: str, source: str,
        started: float, progress: ProgressCallback | None,
    ) -> AuditReport:
        self._check_cancel()
        repo_full = f"{owner}/{repo_name}"
        self._notify(progress, 0.06, "Fetching repository metadata…")

        try:
            repo_meta = self._fetch_repo_info(owner, repo_name)
        except GitHubRateLimitError as exc:
            raise AuditError(str(exc)) from exc
        except GitHubAPIError as exc:
            raise AuditError(str(exc)) from exc

        if repo_meta.get("size") == 0:
            raise EmptyRepositoryError("Repository is empty.")

        self._check_cancel()
        self._notify(progress, 0.10, f"Fetching profile & email hints for {owner}…")
        try:
            user_info = self._fetch_user_info(owner)
        except GitHubRateLimitError as exc:
            raise AuditError(str(exc)) from exc
        except GitHubAPIError:
            user_info = {
                "avatar_url": f"https://github.com/{owner}.png",
                "login": owner, "name": owner, "email": None,
            }

        self._check_cancel()
        try:
            known_emails = self._fetch_known_emails(owner)
        except GitHubRateLimitError as exc:
            raise AuditError(str(exc)) from exc
        except GitHubAPIError:
            known_emails = set()

        cached = self._get_cached_partial(repo_full, owner)
        if cached is not None:
            return self._partial_to_report(
                cached, source, repo_name,
                repo_meta.get("default_branch"), user_info, started,
            )

        try:
            self._check_cancel()
            self._notify(progress, 0.14, "Fetching commit list from GitHub API…")
            partial = self._quick_scan_repo(
                owner, repo_name, repo_meta, owner, user_info, known_emails,
                progress=progress,
                progress_base=0.16,
                progress_span=0.78,
            )
        except GitHubRateLimitError as exc:
            raise AuditError(str(exc)) from exc
        except AuditCancelledError:
            raise
        except EmptyRepositoryError:
            raise
        except GitHubAPIError as exc:
            raise AuditError(str(exc)) from exc

        self._check_cancel()
        self._notify(progress, 0.96, "Compiling findings…")
        self._set_cached_partial(repo_full, owner, partial)
        return self._partial_to_report(
            partial, source, repo_name,
            repo_meta.get("default_branch"), user_info, started,
        )

    def _quick_scan_repo(
        self,
        owner: str,
        repo_name: str,
        repo_meta: dict,
        username: str,
        user_info: dict,
        known_emails: set[str],
        progress: ProgressCallback | None = None,
        progress_base: float = 0.1,
        progress_span: float = 0.8,
    ) -> RepoAuditPartial:
        self._check_cancel()
        repo_full = f"{owner}/{repo_name}"
        cap = self.max_commits_per_repo or 100

        if progress is not None:
            self._notify(progress, progress_base, f"Fetching commit list for {repo_full}…")

        commits_data: list[dict] = []
        page = 1
        try:
            while len(commits_data) < cap:
                self._check_cancel()
                chunk = self.api.get_json(
                    f"/repos/{owner}/{repo_name}/commits",
                    params={"per_page": 100, "page": page},
                )
                if not chunk:
                    break
                commits_data.extend(chunk)
                if len(chunk) < 100:
                    break
                page += 1
                if page > 20:
                    break
        except GitHubRateLimitError:
            raise
        except AuditCancelledError:
            raise
        except EmptyRepoAPIError as exc:
            raise EmptyRepositoryError("Repository is empty.") from exc
        except GitHubAPIError as exc:
            raise AuditError(f"Failed to fetch commits for {repo_full}: {exc}") from exc

        commits_data = commits_data[:cap]
        records = []
        for c in commits_data:
            cd = c.get("commit") or {}
            ad = cd.get("author") or {}
            cm = cd.get("committer") or {}
            authored = _parse_iso(ad.get("date"))
            committed = _parse_iso(cm.get("date")) or authored
            if authored is None:
                authored = committed
            if authored is None:
                continue
            committed = committed or authored
            parents = c.get("parents") or []
            msg = cd.get("message") or ""
            records.append({
                "sha": c.get("sha") or "",
                "author_name": ad.get("name") or "",
                "author_email": ad.get("email") or "",
                "committer_name": cm.get("name") or "",
                "committer_email": cm.get("email") or "",
                "authored": _ensure_utc(authored),
                "committed": _ensure_utc(committed),
                "message": msg.splitlines()[0][:200] if msg else "",
                "is_merge": len(parents) > 1,
            })

        if not records:
            raise EmptyRepositoryError("Repository has no commits.")

        total = len(records)
        if progress is not None:
            self._notify(
                progress,
                progress_base + progress_span * 0.15,
                f"Analyzing commit timestamps & emails (0/{total})…",
            )

        burst_indices = detect_burst_indices([r["committed"] for r in records])

        repo_created_at = repo_meta.get("created_at") if isinstance(repo_meta, dict) else None
        repo_pushed_at = repo_meta.get("pushed_at") if isinstance(repo_meta, dict) else None
        is_fork_flag = bool(repo_meta.get("fork", False)) if isinstance(repo_meta, dict) else False
        date_manip = detect_date_manipulation(
            records,
            repo_created_at=repo_created_at if isinstance(repo_created_at, datetime) else None,
            repo_pushed_at=repo_pushed_at if isinstance(repo_pushed_at, datetime) else None,
            threshold_hours=self.threshold_hours,
            is_fork=is_fork_flag,
        )

        owner_login = user_info.get("login") or owner
        owner_name = user_info.get("name") or owner_login
        public_email = user_info.get("email")

        details: list[SuspiciousCommit] = []
        buckets = {label: 0 for label, _ in self.GAP_BUCKETS}
        first_dt: datetime | None = None
        last_dt: datetime | None = None
        suspicious = 0
        email_mismatches = 0
        author_committer_email_mismatches = 0
        external_email_commits = 0
        bot_email_commits = 0
        bot_commits = 0
        burst_commits = 0
        date_manip_commits = 0
        bulk_backdated_commits = 0
        chronology_jumps = 0

        distinct_author_keys: set[str] = set()
        for r in records:
            if is_bot_identity(r["author_name"], r["author_email"]):
                continue
            key = _author_key(r["author_name"], r["author_email"])
            if key and key != "e:":
                distinct_author_keys.add(key)

        distinct_authors = len(distinct_author_keys)
        collaborative = distinct_authors >= 2 and total >= 2

        commit_breakdowns: list[CommitScoreBreakdown] = []

        for idx, r in enumerate(records):
            self._check_cancel()
            authored = r["authored"]
            committed = r["committed"]
            gap_hours = (committed - authored).total_seconds() / 3600.0

            first_dt = authored if first_dt is None else min(first_dt, authored)
            last_dt = authored if last_dt is None else max(last_dt, authored)

            if r["is_merge"]:
                done = idx + 1
                if progress is not None and (done % 20 == 0 or done == total):
                    ratio = progress_base + progress_span * (0.15 + 0.8 * (done / max(total, 1)))
                    self._notify(progress, ratio, f"Analyzing commit timestamps & emails ({done}/{total})…")
                continue

            email_res = analyze_email_mismatch(
                r["author_email"], r["committer_email"],
                r["author_name"], r["committer_name"],
                owner, owner_name, public_email, known_emails,
            )
            is_ac_diff = email_res["is_author_committer_mismatch"]
            is_external = email_res["is_external_email"]
            is_bot_email = email_res["is_bot_email"]
            is_email_mismatch = email_res["is_mismatch"]

            is_bot_commit = (
                is_bot_email
                or is_bot_identity(r["author_name"], r["author_email"])
                or is_bot_identity(r["committer_name"], r["committer_email"])
            )

            if is_email_mismatch:
                email_mismatches += 1
            if is_ac_diff:
                author_committer_email_mismatches += 1
            if is_external:
                external_email_commits += 1
            if is_bot_email:
                bot_email_commits += 1
            if is_bot_commit:
                bot_commits += 1

            is_burst = idx in burst_indices
            if is_burst:
                burst_commits += 1

            dm = date_manip.get(idx, {})
            is_backdated = bool(dm.get("is_backdated", abs(gap_hours) > self.threshold_hours))
            is_date_manipulated = bool(dm.get("is_date_manipulated", False))
            is_bulk_backdated = bool(dm.get("is_bulk_backdated", False))
            is_chronology_jump = bool(dm.get("is_chronology_jump", False))
            is_predates_repo = bool(dm.get("is_predates_repo", False))
            manip_signals = tuple(dm.get("signals", []))

            if is_date_manipulated:
                date_manip_commits += 1
            if is_bulk_backdated:
                bulk_backdated_commits += 1
            if is_chronology_jump:
                chronology_jumps += 1

            noreply_ok = is_noreply_allowlisted(r["author_email"], owner)
            cb = score_commit(
                is_date_manipulated=is_date_manipulated,
                is_bulk_backdated=is_bulk_backdated,
                is_chronology_jump=is_chronology_jump,
                is_predates_repo=is_predates_repo,
                is_backdated=is_backdated,
                is_burst=is_burst,
                is_duplicate=False,
                is_empty=False,
                is_email_mismatch=is_email_mismatch,
                is_author_committer_mismatch=is_ac_diff,
                is_external_email=is_external,
                is_bot_commit=is_bot_commit,
                is_bot_email=is_bot_email,
                is_noreply_allowlisted=noreply_ok,
                is_docs_only=False,
                is_bulk_upload=is_bulk_upload_message(r["message"]),
                collaborative=collaborative,
                config=self.scoring_config,
            )
            commit_breakdowns.append(cb)

            is_low_signal_excluded = cb.skipped_reason == "low_signal_non_code"

            suspicious_here = not is_low_signal_excluded and (
                is_backdated
                or is_date_manipulated
                or is_burst
                or is_email_mismatch
            )

            if suspicious_here:
                suspicious += 1
                buckets[self._bucket_for(gap_hours)] += 1
                details.append(
                    SuspiciousCommit(
                        commit_hash=r["sha"],
                        short_hash=r["sha"][:8],
                        repo_name=repo_full,
                        author=r["author_name"] or "unknown",
                        author_email=r["author_email"],
                        committer=r["committer_name"] or "unknown",
                        committer_email=r["committer_email"],
                        author_date=authored,
                        committer_date=committed,
                        time_gap_hours=round(gap_hours, 2),
                        message=r["message"],
                        is_duplicate=False,
                        is_email_mismatch=is_email_mismatch,
                        is_author_committer_mismatch=is_ac_diff,
                        is_external_email=is_external,
                        is_bot_email=is_bot_email,
                        is_bot_commit=is_bot_commit,
                        is_burst=is_burst,
                        is_backdated=is_backdated,
                        is_empty=False,
                        is_date_manipulated=is_date_manipulated,
                        is_bulk_backdated=is_bulk_backdated,
                        is_chronology_jump=is_chronology_jump,
                        is_predates_repo=is_predates_repo,
                        date_manip_signals=manip_signals,
                        score_points=cb.total_points,
                        score_breakdown=cb,
                    )
                )

            done = idx + 1
            if progress is not None and (done % 20 == 0 or done == total):
                ratio = progress_base + progress_span * (0.15 + 0.8 * (done / max(total, 1)))
                self._notify(
                    progress,
                    ratio,
                    f"Analyzing commit timestamps & emails ({done}/{total})…",
                )

        self._check_cancel()
        breakdown = compute_score_breakdown(
            details,
            total,
            collaborative=collaborative,
            threshold_hours=self.threshold_hours,
            config=self.scoring_config,
            commit_breakdowns=commit_breakdowns,
        )
        fraud_score = breakdown.final_score
        has_high_signal = breakdown.high_signal_commits > 0

        details.sort(
            key=lambda c: (
                c.is_date_manipulated,
                c.is_bulk_backdated,
                c.is_chronology_jump,
                c.is_burst,
                c.is_backdated,
                c.is_empty,
                c.is_email_mismatch,
                c.is_duplicate,
                abs(c.time_gap_hours),
            ),
            reverse=True,
        )

        if progress is not None:
            self._notify(
                progress,
                progress_base + progress_span,
                f"Analyzed {total:,} commits…",
            )

        return RepoAuditPartial(
            repo_name=repo_full,
            repo_url=f"https://github.com/{repo_full}",
            total_commits=total,
            suspicious_commits=suspicious,
            fraud_score=fraud_score,
            verdict=self._verdict(fraud_score, has_high_signal=has_high_signal),
            suspicious_details=details,
            gap_distribution=buckets,
            email_mismatches=email_mismatches,
            author_committer_email_mismatches=author_committer_email_mismatches,
            external_email_commits=external_email_commits,
            bot_email_commits=bot_email_commits,
            bot_commits=bot_commits,
            burst_commits=burst_commits,
            duplicate_commits=0,
            date_manipulation_commits=date_manip_commits,
            bulk_backdated_commits=bulk_backdated_commits,
            chronology_jumps=chronology_jumps,
            truncated=len(commits_data) >= cap,
            error=None,
            scan_mode="quick",
            first_commit_date=first_dt,
            last_commit_date=last_dt,
            distinct_authors=distinct_authors,
            collaborative=collaborative,
            score_breakdown=breakdown,
            scoring_profile=self.scoring_profile,
            has_high_signal=has_high_signal,
        )

    def audit_profile(
        self,
        username: str,
        source: str,
        progress: ProgressCallback | None = None,
    ) -> AuditReport:
        self._check_cancel()
        started = time.perf_counter()
        self._notify(progress, 0.02, f"Fetching profile & repositories for {username}…")

        try:
            user_info = self._fetch_user_info(username)
            known_emails = self._fetch_known_emails(username)
        except GitHubRateLimitError as exc:
            raise AuditError(str(exc)) from exc

        self._check_cancel()
        try:
            repos = self.api.get_json(
                f"/users/{username}/repos",
                params={"per_page": 100, "sort": "pushed", "direction": "desc"},
            )
        except GitHubRateLimitError as exc:
            raise AuditError(str(exc)) from exc
        except GitHubAPIError as exc:
            raise AuditError(f"Failed to fetch profile: {exc}") from exc

        if not repos:
            raise EmptyRepositoryError(f"No public repositories found for {username}.")

        eligible = []
        for r in repos:
            if r.get("size", 0) == 0:
                continue
            if r.get("fork") and not self.include_forks:
                continue
            eligible.append(r)

        if not eligible:
            raise EmptyRepositoryError(
                f"No eligible repositories found for {username} (empty/fork repos skipped)."
            )

        eligible.sort(
            key=lambda r: r.get("pushed_at") or r.get("updated_at") or "",
            reverse=True,
        )
        eligible = eligible[: self.max_profile_repos]
        total_repos = len(eligible)
        public_email = user_info.get("email")

        self._check_cancel()
        self._notify(
            progress,
            0.08,
            f"Analyzing commit timestamps & emails across {total_repos} repositories…",
        )

        partials: list[RepoAuditPartial] = []
        completed = 0

        def scan_one(r: dict) -> RepoAuditPartial:
            self._check_cancel()
            owner = (r.get("owner") or {}).get("login") or username
            name = r["name"]
            repo_full = f"{owner}/{name}"

            cached = self._get_cached_partial(repo_full, username)
            if cached is not None:
                return cached

            if self.scan_mode == "quick":
                partial = self._quick_scan_repo(
                    owner, name, r, username, user_info, known_emails
                )
            else:
                partial = self._deep_scan_repo_profile(
                    owner, name, r, username, user_info, known_emails, public_email
                )

            self._set_cached_partial(repo_full, username, partial)
            return partial

        workers = 4 if self.scan_mode == "deep" else max(
            1, min(self.max_concurrent_repos, total_repos)
        )

        rate_limit_exc: GitHubRateLimitError | None = None
        with ThreadPoolExecutor(max_workers=workers) as executor:
            future_map = {executor.submit(scan_one, r): r for r in eligible}
            for fut in as_completed(future_map):
                self._check_cancel()
                r = future_map[fut]
                try:
                    partial = fut.result()
                except AuditCancelledError:
                    for f in future_map:
                        f.cancel()
                    raise
                except GitHubRateLimitError as exc:
                    rate_limit_exc = exc
                    for f in future_map:
                        f.cancel()
                    break
                except Exception as exc:
                    owner = (r.get("owner") or {}).get("login") or username
                    repo_full = f"{owner}/{r.get('name', 'unknown')}"
                    partial = RepoAuditPartial(
                        repo_name=repo_full,
                        repo_url=f"https://github.com/{repo_full}",
                        total_commits=0,
                        suspicious_commits=0,
                        fraud_score=0.0,
                        verdict="Legitimate",
                        error=str(exc),
                        scan_mode=self.scan_mode,
                        scoring_profile=self.scoring_profile,
                        has_high_signal=False,
                    )

                completed += 1
                partials.append(partial)
                if self.on_repo_complete:
                    try:
                        self.on_repo_complete(partial, completed, total_repos)
                    except Exception:
                        pass

                label_prefix = "Deep-audited" if partial.scan_mode == "deep" else "Analyzed"
                self._notify(
                    progress,
                    0.1 + 0.85 * (completed / max(total_repos, 1)),
                    f"{label_prefix} {partial.repo_name} ({completed}/{total_repos})",
                )

        if rate_limit_exc is not None:
            raise AuditError(str(rate_limit_exc)) from rate_limit_exc

        if completed == 0 and not partials:
            raise EmptyRepositoryError("No repositories could be scanned.")

        total_commits = 0
        suspicious_commits = 0
        total_gap_dist = {k: 0 for k, _ in self.GAP_BUCKETS}
        first_date = None
        last_date = None
        scanned_repos: list[str] = []
        email_mismatches = 0
        author_committer_email_mismatches = 0
        external_email_commits = 0
        bot_email_commits = 0
        bot_commits = 0
        burst_commits = 0
        duplicate_commits = 0
        date_manip_commits = 0
        bulk_backdated_commits = 0
        chronology_jumps = 0
        all_details: list[SuspiciousCommit] = []
        max_distinct_authors = 0
        any_collaborative = False

        for p in partials:
            if p.error and p.total_commits == 0:
                continue
            scanned_repos.append(p.repo_name)
            total_commits += p.total_commits
            suspicious_commits += p.suspicious_commits
            email_mismatches += p.email_mismatches
            author_committer_email_mismatches += p.author_committer_email_mismatches
            external_email_commits += p.external_email_commits
            bot_email_commits += p.bot_email_commits
            bot_commits += p.bot_commits
            burst_commits += p.burst_commits
            duplicate_commits += p.duplicate_commits
            date_manip_commits += p.date_manipulation_commits
            bulk_backdated_commits += p.bulk_backdated_commits
            chronology_jumps += p.chronology_jumps
            max_distinct_authors = max(max_distinct_authors, p.distinct_authors)
            any_collaborative = any_collaborative or p.collaborative
            for k, v in p.gap_distribution.items():
                total_gap_dist[k] = total_gap_dist.get(k, 0) + v
            all_details.extend(p.suspicious_details)
            if p.first_commit_date:
                first_date = p.first_commit_date if not first_date else min(first_date, p.first_commit_date)
            if p.last_commit_date:
                last_date = p.last_commit_date if not last_date else max(last_date, p.last_commit_date)

        if total_commits == 0:
            raise EmptyRepositoryError(
                "No commits found across the profile's repositories."
            )

        self._check_cancel()
        collaborative = any_collaborative or len(scanned_repos) > 1 or max_distinct_authors >= 2
        breakdown = compute_score_breakdown(
            all_details,
            total_commits,
            collaborative=collaborative,
            threshold_hours=self.threshold_hours,
            config=self.scoring_config,
        )
        fraud_score = breakdown.final_score
        has_high_signal = breakdown.high_signal_commits > 0

        all_details.sort(
            key=lambda c: (
                c.is_date_manipulated,
                c.is_bulk_backdated,
                c.is_chronology_jump,
                c.is_burst,
                c.is_backdated,
                c.is_empty,
                c.is_email_mismatch,
                c.is_duplicate,
                abs(c.time_gap_hours),
            ),
            reverse=True,
        )

        self._notify(progress, 0.97, "Compiling findings…")

        return AuditReport(
            repo_url=source,
            repo_name=f"{username}'s Profile",
            default_branch=None,
            total_commits=total_commits,
            suspicious_commits=suspicious_commits,
            fraud_score=fraud_score,
            verdict=self._verdict(fraud_score, has_high_signal=has_high_signal),
            threshold_hours=self.threshold_hours,
            suspicious_details=all_details,
            gap_distribution=total_gap_dist,
            first_commit_date=first_date,
            last_commit_date=last_date,
            scanned_commits=total_commits,
            truncated=False,
            duration_seconds=round(time.perf_counter() - started, 3),
            scanned_repositories=scanned_repos,
            email_mismatches=email_mismatches,
            author_committer_email_mismatches=author_committer_email_mismatches,
            external_email_commits=external_email_commits,
            bot_email_commits=bot_email_commits,
            bot_commits=bot_commits,
            burst_commits=burst_commits,
            duplicate_commits=duplicate_commits,
            date_manipulation_commits=date_manip_commits,
            bulk_backdated_commits=bulk_backdated_commits,
            chronology_jumps=chronology_jumps,
            distinct_authors=max_distinct_authors,
            collaborative=collaborative,
            score_breakdown=breakdown,
            avatar_url=user_info.get("avatar_url"),
            owner_login=user_info.get("login"),
            owner_name=user_info.get("name"),
            scoring_profile=self.scoring_profile,
            has_high_signal=has_high_signal,
            scan_mode=self.scan_mode,
        )

    def _deep_scan_repo_profile(
        self,
        owner: str,
        repo_name: str,
        repo_meta: dict,
        username: str,
        user_info: dict,
        known_emails: set[str],
        public_email: str | None,
    ) -> RepoAuditPartial:
        self._check_cancel()
        repo_full = f"{owner}/{repo_name}"
        repo_url = f"https://github.com/{repo_full}"
        repo_created_at = _parse_iso(repo_meta.get("created_at")) if repo_meta else None
        repo_pushed_at = _parse_iso(repo_meta.get("pushed_at")) if repo_meta else None
        is_fork_flag = bool(repo_meta.get("fork", False)) if repo_meta else False

        tmpdir = tempfile.mkdtemp(prefix="commit-auditor-repo-")
        repo = None
        try:
            dest = Path(tmpdir) / "repo"
            cap = self.max_commits_per_repo
            repo = self._clone(repo_url, dest, None, depth=cap)
            self._check_cancel()
            report = self._analyze(
                repo, repo_url, time.perf_counter(), None,
                username=username,
                known_emails=known_emails,
                public_email=public_email,
                owner_info=user_info,
                repo_created_at=repo_created_at,
                repo_pushed_at=repo_pushed_at,
                is_fork=is_fork_flag,
                repo_full_name=repo_full,
                max_commits=cap,
            )
            return self._report_to_partial(report, repo_full, "deep")
        finally:
            if repo is not None:
                try:
                    repo.close()
                except Exception:
                    pass
            shutil.rmtree(tmpdir, ignore_errors=True)

    def _report_to_partial(
        self, report: AuditReport, repo_full: str, scan_mode: str
    ) -> RepoAuditPartial:
        return RepoAuditPartial(
            repo_name=repo_full,
            repo_url=report.repo_url,
            total_commits=report.total_commits,
            suspicious_commits=report.suspicious_commits,
            fraud_score=report.fraud_score,
            verdict=report.verdict,
            suspicious_details=report.suspicious_details,
            gap_distribution=report.gap_distribution,
            email_mismatches=report.email_mismatches,
            author_committer_email_mismatches=report.author_committer_email_mismatches,
            external_email_commits=report.external_email_commits,
            bot_email_commits=report.bot_email_commits,
            bot_commits=report.bot_commits,
            burst_commits=report.burst_commits,
            duplicate_commits=report.duplicate_commits,
            date_manipulation_commits=report.date_manipulation_commits,
            bulk_backdated_commits=report.bulk_backdated_commits,
            chronology_jumps=report.chronology_jumps,
            truncated=report.truncated,
            error=None,
            scan_mode=scan_mode,
            first_commit_date=report.first_commit_date,
            last_commit_date=report.last_commit_date,
            distinct_authors=report.distinct_authors,
            collaborative=report.collaborative,
            score_breakdown=report.score_breakdown,
            scoring_profile=report.scoring_profile,
            has_high_signal=report.has_high_signal,
        )

    def _partial_to_report(
        self,
        partial: RepoAuditPartial,
        source: str,
        repo_name: str,
        default_branch: str | None,
        user_info: dict,
        started: float,
    ) -> AuditReport:
        owner_login = (user_info or {}).get("login")
        owner_name = (user_info or {}).get("name")
        if not owner_login and "/" in partial.repo_name:
            owner_login = partial.repo_name.split("/", 1)[0]
        avatar_url = (user_info or {}).get("avatar_url") or (
            f"https://github.com/{owner_login}.png" if owner_login else None
        )
        return AuditReport(
            repo_url=source,
            repo_name=repo_name,
            default_branch=default_branch,
            total_commits=partial.total_commits,
            suspicious_commits=partial.suspicious_commits,
            fraud_score=partial.fraud_score,
            verdict=partial.verdict,
            threshold_hours=self.threshold_hours,
            suspicious_details=partial.suspicious_details,
            gap_distribution=partial.gap_distribution,
            first_commit_date=partial.first_commit_date,
            last_commit_date=partial.last_commit_date,
            scanned_commits=partial.total_commits,
            truncated=partial.truncated,
            duration_seconds=round(time.perf_counter() - started, 3),
            scanned_repositories=[partial.repo_name],
            email_mismatches=partial.email_mismatches,
            author_committer_email_mismatches=partial.author_committer_email_mismatches,
            external_email_commits=partial.external_email_commits,
            bot_email_commits=partial.bot_email_commits,
            bot_commits=partial.bot_commits,
            burst_commits=partial.burst_commits,
            duplicate_commits=partial.duplicate_commits,
            date_manipulation_commits=partial.date_manipulation_commits,
            bulk_backdated_commits=partial.bulk_backdated_commits,
            chronology_jumps=partial.chronology_jumps,
            distinct_authors=partial.distinct_authors,
            collaborative=partial.collaborative,
            avatar_url=avatar_url,
            owner_login=owner_login,
            owner_name=owner_name,
            score_breakdown=partial.score_breakdown,
            scoring_profile=partial.scoring_profile or self.scoring_profile,
            has_high_signal=partial.has_high_signal,
            scan_mode=partial.scan_mode or self.scan_mode,
        )

    def _analyze(
        self,
        repo: Repo,
        source: str,
        started: float,
        progress: ProgressCallback | None,
        *,
        username: str | None = None,
        known_emails: set[str] | None = None,
        public_email: str | None = None,
        owner_info: dict | None = None,
        repo_created_at: datetime | None = None,
        repo_pushed_at: datetime | None = None,
        is_fork: bool = False,
        repo_full_name: str | None = None,
        max_commits: int | None = None,
    ) -> AuditReport:
        self._check_cancel()
        try:
            repo.head.commit
        except Exception as exc:
            raise EmptyRepositoryError("Repository has no commits on its default branch.") from exc

        self._notify(progress, 0.12, "Analyzing commit timestamps, emails & duplicate patches…")

        owner_username = username
        repo_name = self._repo_name_from_source(source)
        if not owner_username:
            m = re.match(r"^https?://github\.com/([^/]+)/([^/]+?)(?:\.git)?/?$", source)
            if m:
                owner_username = m.group(1)
                repo_name = m.group(2)
            else:
                m2 = re.match(r"^https?://github\.com/([^/]+)/?$", source)
                if m2:
                    owner_username = m2.group(1)

        actual_username = owner_username or repo_name

        if owner_info is None:
            if owner_username:
                try:
                    owner_info = self._fetch_user_info(actual_username)
                except GitHubRateLimitError:
                    owner_info = {
                        "avatar_url": f"https://github.com/{actual_username}.png",
                        "login": actual_username, "name": actual_username, "email": None,
                    }
                except GitHubAPIError:
                    owner_info = {}
            else:
                owner_info = {}

        owner_login = owner_info.get("login") or actual_username
        owner_name = owner_info.get("name") or owner_login
        avatar_url = owner_info.get("avatar_url") or f"https://github.com/{actual_username}.png"

        if known_emails is None:
            try:
                known_emails = self._fetch_known_emails(actual_username)
            except (GitHubRateLimitError, GitHubAPIError):
                known_emails = set()
        if public_email is None:
            public_email = owner_info.get("email")

        repo_full = repo_full_name or (
            f"{owner_username}/{repo_name}" if owner_username else repo_name
        )

        cap = max_commits if max_commits is not None else self.max_commits
        if cap is not None and cap <= 0:
            cap = None

        commits: list = []
        truncated = False
        for idx, commit in enumerate(repo.iter_commits(), start=1):
            if idx % 50 == 0:
                self._check_cancel()
            if cap is not None and idx > cap:
                truncated = True
                break
            commits.append(commit)
            if idx % 250 == 0:
                self._notify(progress, min(0.85, 0.12 + idx / 20_000), f"Analyzed {idx:,} commits…")

        if not commits:
            raise EmptyRepositoryError("Repository has no commits to analyse.")

        self._check_cancel()
        committed_dates = [_ensure_utc(c.committed_datetime) for c in commits]
        burst_indices = detect_burst_indices(committed_dates)

        records_for_dm = [
            {
                "authored": _ensure_utc(c.authored_datetime),
                "committed": _ensure_utc(c.committed_datetime),
                "is_merge": len(c.parents) > 1,
            }
            for c in commits
        ]
        date_manip = detect_date_manipulation(
            records_for_dm,
            repo_created_at=repo_created_at,
            repo_pushed_at=repo_pushed_at,
            threshold_hours=self.threshold_hours,
            is_fork=is_fork,
        )

        patch_hashes: dict[int, str] = {}
        hash_counts: dict[str, list[int]] = {}
        empty_or_trivial: dict[int, bool] = {}
        docs_only_flags: dict[int, bool] = {}
        bulk_upload_flags: dict[int, bool] = {}

        total_for_progress = len(commits)
        if progress is not None:
            self._notify(
                progress,
                0.86,
                f"Running deep duplicate & empty commit checks (0/{total_for_progress})…",
            )

        for idx, commit in enumerate(commits):
            if idx % 50 == 0:
                self._check_cancel()
            if not commit.parents:
                empty_or_trivial[idx] = False
                docs_only_flags[idx] = False
                bulk_upload_flags[idx] = False
                continue
            p_hash, changed_lines, is_empty, is_docs_only, is_bulk_upload = get_commit_patch_info(commit)
            empty_or_trivial[idx] = is_empty
            docs_only_flags[idx] = is_docs_only
            bulk_upload_flags[idx] = is_bulk_upload
            if p_hash and changed_lines >= 3:
                patch_hashes[idx] = p_hash
                hash_counts.setdefault(p_hash, []).append(idx)
            if progress is not None and total_for_progress > 0 and ((idx + 1) % 50 == 0 or idx + 1 == total_for_progress):
                ratio = 0.86 + 0.06 * ((idx + 1) / total_for_progress)
                self._notify(
                    progress,
                    ratio,
                    f"Running deep duplicate & empty commit checks ({idx + 1}/{total_for_progress})…",
                )

        duplicate_indices: set[int] = set()
        for p_hash, indices in hash_counts.items():
            if len(indices) < 2:
                continue
            msgs = [((commits[i].message or "").strip().lower()) for i in indices]
            is_revert_pair = len(indices) == 2 and any(
                "revert" in m or "reapply" in m for m in msgs
            )
            if not is_revert_pair:
                duplicate_indices.update(indices[1:])

        total = len(commits)
        suspicious = 0
        details: list[SuspiciousCommit] = []
        buckets = {label: 0 for label, _ in self.GAP_BUCKETS}
        first_dt: datetime | None = None
        last_dt: datetime | None = None
        email_mismatches = 0
        author_committer_email_mismatches = 0
        external_email_commits = 0
        bot_email_commits = 0
        bot_commits = 0
        duplicate_commits = 0
        burst_commits = 0
        date_manip_commits = 0
        bulk_backdated_commits = 0
        chronology_jumps = 0

        distinct_author_keys: set[str] = set()
        for commit in commits:
            an = commit.author.name or ""
            ae = commit.author.email or ""
            if is_bot_identity(an, ae):
                continue
            key = _author_key(an, ae)
            if key and key != "e:":
                distinct_author_keys.add(key)

        distinct_authors = len(distinct_author_keys)
        collaborative = distinct_authors >= 2 and total >= 2

        commit_breakdowns: list[CommitScoreBreakdown] = []

        for idx, commit in enumerate(commits):
            if idx % 50 == 0:
                self._check_cancel()
            authored = _ensure_utc(commit.authored_datetime)
            committed = _ensure_utc(commit.committed_datetime)
            gap_hours = (committed - authored).total_seconds() / 3600.0
            first_dt = authored if first_dt is None else min(first_dt, authored)
            last_dt = authored if last_dt is None else max(last_dt, authored)

            author_email = (commit.author.email or "").strip()
            author_name = commit.author.name or ""
            committer_email = (commit.committer.email or "").strip()
            committer_name = commit.committer.name or ""

            email_res = analyze_email_mismatch(
                author_email, committer_email,
                author_name, committer_name,
                actual_username, owner_name, public_email, known_emails,
            )
            is_ac_diff = email_res["is_author_committer_mismatch"]
            is_external = email_res["is_external_email"]
            is_bot_email = email_res["is_bot_email"]
            is_email_mismatch = email_res["is_mismatch"]

            is_bot_commit = (
                is_bot_email
                or is_bot_identity(author_name, author_email)
                or is_bot_identity(committer_name, committer_email)
            )

            if is_email_mismatch:
                email_mismatches += 1
            if is_ac_diff:
                author_committer_email_mismatches += 1
            if is_external:
                external_email_commits += 1
            if is_bot_email:
                bot_email_commits += 1
            if is_bot_commit:
                bot_commits += 1

            is_dup = idx in duplicate_indices
            if is_dup:
                duplicate_commits += 1

            is_burst = idx in burst_indices
            if is_burst:
                burst_commits += 1

            is_empty = empty_or_trivial.get(idx, False)

            dm = date_manip.get(idx, {})
            is_backdated = bool(dm.get("is_backdated", abs(gap_hours) > self.threshold_hours))
            is_date_manipulated = bool(dm.get("is_date_manipulated", False))
            is_bulk_backdated = bool(dm.get("is_bulk_backdated", False))
            is_chronology_jump = bool(dm.get("is_chronology_jump", False))
            is_predates_repo = bool(dm.get("is_predates_repo", False))
            manip_signals = tuple(dm.get("signals", []))

            if is_date_manipulated:
                date_manip_commits += 1
            if is_bulk_backdated:
                bulk_backdated_commits += 1
            if is_chronology_jump:
                chronology_jumps += 1

            noreply_ok = is_noreply_allowlisted(author_email, actual_username)
            cb = score_commit(
                is_date_manipulated=is_date_manipulated,
                is_bulk_backdated=is_bulk_backdated,
                is_chronology_jump=is_chronology_jump,
                is_predates_repo=is_predates_repo,
                is_backdated=is_backdated,
                is_burst=is_burst,
                is_duplicate=is_dup,
                is_empty=is_empty,
                is_email_mismatch=is_email_mismatch,
                is_author_committer_mismatch=is_ac_diff,
                is_external_email=is_external,
                is_bot_commit=is_bot_commit,
                is_bot_email=is_bot_email,
                is_noreply_allowlisted=noreply_ok,
                is_docs_only=docs_only_flags.get(idx, False),
                is_bulk_upload=bulk_upload_flags.get(idx, False),
                collaborative=collaborative,
                config=self.scoring_config,
            )
            commit_breakdowns.append(cb)

            is_low_signal_excluded = cb.skipped_reason == "low_signal_non_code"

            suspicious_here = not is_low_signal_excluded and (
                is_backdated
                or is_date_manipulated
                or is_burst
                or is_dup
                or is_empty
                or is_email_mismatch
            )

            if suspicious_here:
                suspicious += 1
                buckets[self._bucket_for(gap_hours)] += 1
                details.append(
                    SuspiciousCommit(
                        commit_hash=commit.hexsha,
                        short_hash=commit.hexsha[:8],
                        repo_name=repo_full,
                        author=commit.author.name or "unknown",
                        author_email=author_email,
                        committer=committer_name or "unknown",
                        committer_email=committer_email,
                        author_date=authored,
                        committer_date=committed,
                        time_gap_hours=round(gap_hours, 2),
                        message=self._first_line(commit.message),
                        is_duplicate=is_dup,
                        is_email_mismatch=is_email_mismatch,
                        is_author_committer_mismatch=is_ac_diff,
                        is_external_email=is_external,
                        is_bot_email=is_bot_email,
                        is_bot_commit=is_bot_commit,
                        is_burst=is_burst,
                        is_backdated=is_backdated,
                        is_empty=is_empty,
                        is_date_manipulated=is_date_manipulated,
                        is_bulk_backdated=is_bulk_backdated,
                        is_chronology_jump=is_chronology_jump,
                        is_predates_repo=is_predates_repo,
                        date_manip_signals=manip_signals,
                        score_points=cb.total_points,
                        score_breakdown=cb,
                    )
                )

        self._check_cancel()
        breakdown = compute_score_breakdown(
            details,
            total,
            collaborative=collaborative,
            threshold_hours=self.threshold_hours,
            config=self.scoring_config,
            commit_breakdowns=commit_breakdowns,
        )
        fraud_score = breakdown.final_score
        has_high_signal = breakdown.high_signal_commits > 0

        details.sort(
            key=lambda c: (
                c.is_date_manipulated,
                c.is_bulk_backdated,
                c.is_chronology_jump,
                c.is_burst,
                c.is_backdated,
                c.is_empty,
                c.is_email_mismatch,
                c.is_duplicate,
                abs(c.time_gap_hours),
            ),
            reverse=True,
        )

        self._notify(progress, 0.97, "Compiling findings…")

        return AuditReport(
            repo_url=source,
            repo_name=repo_name,
            default_branch=self._active_branch(repo),
            total_commits=total,
            suspicious_commits=suspicious,
            fraud_score=fraud_score,
            verdict=self._verdict(fraud_score, has_high_signal=has_high_signal),
            threshold_hours=self.threshold_hours,
            suspicious_details=details,
            gap_distribution=buckets,
            first_commit_date=first_dt,
            last_commit_date=last_dt,
            scanned_commits=total,
            truncated=truncated,
            duration_seconds=round(time.perf_counter() - started, 3),
            email_mismatches=email_mismatches,
            author_committer_email_mismatches=author_committer_email_mismatches,
            external_email_commits=external_email_commits,
            bot_email_commits=bot_email_commits,
            bot_commits=bot_commits,
            burst_commits=burst_commits,
            duplicate_commits=duplicate_commits,
            date_manipulation_commits=date_manip_commits,
            bulk_backdated_commits=bulk_backdated_commits,
            chronology_jumps=chronology_jumps,
            distinct_authors=distinct_authors,
            collaborative=collaborative,
            score_breakdown=breakdown,
            avatar_url=avatar_url,
            owner_login=owner_login,
            owner_name=owner_name,
            scoring_profile=self.scoring_profile,
            has_high_signal=has_high_signal,
            scan_mode=self.scan_mode,
        )

    # -- helpers ------------------------------------------------------------- #

    @staticmethod
    def _is_local_source(source: str) -> bool:
        return not source.startswith(_SAFE_PROTOCOLS)

    def _validate_source(self, source: str) -> None:
        if not self._is_local_source(source):
            return
        if not self.allow_local_repos:
            raise AuditError(
                "Unsupported repository URL. Use an https://, git://, ssh:// or git@host:owner/repo.git URL."
            )
        path = Path(source).expanduser()
        if not path.exists():
            raise AuditError(f"Local path does not exist: {source}")

    def _open_local(self, source: str) -> Repo:
        try:
            return Repo(Path(source).expanduser())
        except (InvalidGitRepositoryError, Exception) as exc:
            raise AuditError(f"Not a valid git repository: {source}") from exc

    def _clone(
        self,
        url: str,
        destination: Path,
        progress: ProgressCallback | None,
        depth: int | None = None,
    ) -> Repo:
        self._check_cancel()
        self._notify(progress, 0.08, "Cloning repository…")
        env = os.environ.copy()
        env.update(
            GIT_TERMINAL_PROMPT="0",
            GIT_ASKPASS="echo",
            GCM_INTERACTIVE="never",
        )

        multi = ["--quiet"]
        if depth and url.startswith(("http://", "https://")):
            multi = ["--quiet", f"--depth={int(depth)}", "--single-branch"]

        try:
            return Repo.clone_from(url, destination, env=env, multi_options=multi)
        except GitCommandNotFound as exc:
            raise AuditError("Git is not installed or not in PATH.") from exc
        except GitCommandError as exc:
            if depth and url.startswith(("http://", "https://")):
                shutil.rmtree(destination, ignore_errors=True)
                try:
                    return Repo.clone_from(url, destination, env=env, multi_options=["--quiet"])
                except Exception:
                    pass
            stderr = (exc.stderr or "").strip().splitlines()
            detail = stderr[-1] if stderr else str(exc)
            raise AuditError(f"Failed to clone repository: {detail}") from exc
        except Exception as exc:
            raise AuditError(f"Unexpected error: {exc}") from exc

    def _verdict(self, fraud_score: float, has_high_signal: bool = True) -> str:
        """Tier classification with the no-high-signal guardrail.

        When the score reaches the Fraudulent tier but no high-signal anomaly
        (burst, duplicate, or email mismatch) fired, the verdict becomes
        `Needs Review` so reviewers know the score is driven by low-signal
        anomalies only.
        """
        return classify_verdict(
            fraud_score,
            self.scoring_config,
            has_high_signal=has_high_signal,
        )

    def _bucket_for(self, gap_hours: float) -> str:
        gap = abs(gap_hours)
        for label, upper in self.GAP_BUCKETS:
            if upper is None or gap < upper:
                return label
        return self.GAP_BUCKETS[-1][0]

    @staticmethod
    def _first_line(message: str | None, limit: int = 200) -> str:
        if not message:
            return ""
        line = message.strip().splitlines()[0] if message.strip() else ""
        return line[:limit]

    @staticmethod
    def _active_branch(repo: Repo) -> str | None:
        try:
            return repo.active_branch.name
        except TypeError:
            return None

    @staticmethod
    def _repo_name_from_source(source: str) -> str:
        cleaned = source.rstrip("/").removesuffix(".git")
        name = cleaned.replace(":", "/").rsplit("/", 1)[-1]
        return name or "repository"

    @staticmethod
    def _notify(
        callback: ProgressCallback | None,
        progress: float,
        message: str,
    ) -> None:
        if callback is None:
            return
        try:
            callback(max(0.0, min(1.0, progress)), message)
        except Exception:
            pass