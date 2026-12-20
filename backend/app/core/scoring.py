"""Centralized fraud-scoring weights, profiles, corroboration, and formula.

All tunable constants live here so the scoring math is easy to audit and
change without touching detection code.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

ScoringProfile = Literal["strict", "balanced", "lenient"]
SCORING_PROFILES: tuple[ScoringProfile, ...] = ("strict", "balanced", "lenient")


@dataclass(frozen=True)
class CorroborationRule:
    name: str
    requires: tuple[str, ...]
    points: float


@dataclass(frozen=True)
class ScoringConfig:
    profile: ScoringProfile
    weights: dict[str, float]
    corroboration: tuple[CorroborationRule, ...]
    suspicious_threshold: float
    fraudulent_threshold: float
    per_commit_cap: float
    collaborative_email_factor: float
    collaborative_external_email_factor: float
    bot_email_factor: float
    noreply_allowlist_factor: float
    # Corroboration multiplier bounds (applied at repo level)
    corroboration_multiplier_min: float
    corroboration_multiplier_max: float
    # Verdict guardrail cap when no high-signal anomalies present
    guardrail_cap_ratio: float


SCORING_CONFIGS: dict[ScoringProfile, ScoringConfig] = {
    "strict": ScoringConfig(
        profile="strict",
        weights={
            "date_manipulation": 22.0,
            "burst_commits": 35.0,
            "duplicate_patch": 30.0,
            "email_mismatch": 14.0,
            "email_external": 5.0,
            "empty_trivial": 16.0,
            "backdated_simple": 6.0,
            "bot_email": 1.0,
        },
        corroboration=(
            CorroborationRule("date_manipulation+burst_commits", ("date_manipulation", "burst_commits"), 14.0),
            CorroborationRule("date_manipulation+duplicate_patch", ("date_manipulation", "duplicate_patch"), 12.0),
            CorroborationRule("date_manipulation+email_mismatch", ("date_manipulation", "email_mismatch"), 8.0),
            CorroborationRule("date_manipulation+empty_trivial", ("date_manipulation", "empty_trivial"), 8.0),
            CorroborationRule("date_manipulation+predates_repo", ("date_manipulation", "predates_repo"), 14.0),
            CorroborationRule("date_manipulation+chronology_jump", ("date_manipulation", "chronology_jump"), 10.0),
            CorroborationRule("date_manipulation+bulk_backdated", ("date_manipulation", "bulk_backdated"), 12.0),
            CorroborationRule("burst_commits+empty_trivial", ("burst_commits", "empty_trivial"), 8.0),
            CorroborationRule("burst_commits+duplicate_patch", ("burst_commits", "duplicate_patch"), 10.0),
        ),
        suspicious_threshold=5.0,
        fraudulent_threshold=18.0,
        per_commit_cap=70.0,
        collaborative_email_factor=0.25,
        collaborative_external_email_factor=0.15,
        bot_email_factor=0.05,
        noreply_allowlist_factor=0.02,
        corroboration_multiplier_min=1.0,
        corroboration_multiplier_max=1.30,
        guardrail_cap_ratio=0.95,  # 18% × 0.95 ≈ 17.1%
    ),
    "balanced": ScoringConfig(
        profile="balanced",
        weights={
            "date_manipulation": 15.0,
            "burst_commits": 25.0,
            "duplicate_patch": 22.0,
            "email_mismatch": 10.0,
            "email_external": 3.0,
            "empty_trivial": 12.0,
            "backdated_simple": 3.0,
            "bot_email": 0.5,
        },
        corroboration=(
            CorroborationRule("date_manipulation+burst_commits", ("date_manipulation", "burst_commits"), 12.0),
            CorroborationRule("date_manipulation+duplicate_patch", ("date_manipulation", "duplicate_patch"), 10.0),
            CorroborationRule("date_manipulation+email_mismatch", ("date_manipulation", "email_mismatch"), 6.0),
            CorroborationRule("date_manipulation+empty_trivial", ("date_manipulation", "empty_trivial"), 6.0),
            CorroborationRule("date_manipulation+predates_repo", ("date_manipulation", "predates_repo"), 12.0),
            CorroborationRule("date_manipulation+chronology_jump", ("date_manipulation", "chronology_jump"), 8.0),
            CorroborationRule("date_manipulation+bulk_backdated", ("date_manipulation", "bulk_backdated"), 10.0),
            CorroborationRule("burst_commits+empty_trivial", ("burst_commits", "empty_trivial"), 6.0),
            CorroborationRule("burst_commits+duplicate_patch", ("burst_commits", "duplicate_patch"), 8.0),
        ),
        suspicious_threshold=8.0,
        fraudulent_threshold=25.0,
        per_commit_cap=60.0,
        collaborative_email_factor=0.20,
        collaborative_external_email_factor=0.15,
        bot_email_factor=0.05,
        noreply_allowlist_factor=0.02,
        corroboration_multiplier_min=1.0,
        corroboration_multiplier_max=1.25,
        guardrail_cap_ratio=0.96,  # 25% × 0.96 = 24%
    ),
    "lenient": ScoringConfig(
        profile="lenient",
        weights={
            "date_manipulation": 10.0,
            "burst_commits": 16.0,
            "duplicate_patch": 14.0,
            "email_mismatch": 6.0,
            "email_external": 2.0,
            "empty_trivial": 8.0,
            "backdated_simple": 2.0,
            "bot_email": 0.2,
        },
        corroboration=(
            CorroborationRule("date_manipulation+burst_commits", ("date_manipulation", "burst_commits"), 6.0),
            CorroborationRule("date_manipulation+duplicate_patch", ("date_manipulation", "duplicate_patch"), 5.0),
            CorroborationRule("date_manipulation+email_mismatch", ("date_manipulation", "email_mismatch"), 4.0),
            CorroborationRule("date_manipulation+empty_trivial", ("date_manipulation", "empty_trivial"), 4.0),
            CorroborationRule("date_manipulation+predates_repo", ("date_manipulation", "predates_repo"), 6.0),
            CorroborationRule("date_manipulation+chronology_jump", ("date_manipulation", "chronology_jump"), 4.0),
            CorroborationRule("date_manipulation+bulk_backdated", ("date_manipulation", "bulk_backdated"), 5.0),
            CorroborationRule("burst_commits+empty_trivial", ("burst_commits", "empty_trivial"), 4.0),
            CorroborationRule("burst_commits+duplicate_patch", ("burst_commits", "duplicate_patch"), 5.0),
        ),
        suspicious_threshold=12.0,
        fraudulent_threshold=35.0,
        per_commit_cap=50.0,
        collaborative_email_factor=0.15,
        collaborative_external_email_factor=0.10,
        bot_email_factor=0.02,
        noreply_allowlist_factor=0.01,
        corroboration_multiplier_min=1.0,
        corroboration_multiplier_max=1.20,
        guardrail_cap_ratio=0.97,  # 35% × 0.97 ≈ 34%
    ),
}


def get_scoring_config(profile: ScoringProfile | str | None) -> ScoringConfig:
    if profile in SCORING_CONFIGS:
        return SCORING_CONFIGS[profile]  # type: ignore[index]
    return SCORING_CONFIGS["balanced"]


@dataclass
class CommitScoreBreakdown:
    """Per-commit score contribution and explanation."""
    total_points: float = 0.0
    base_points: float = 0.0
    corroboration_points: float = 0.0
    capped: bool = False
    contributions: dict[str, float] = field(default_factory=dict)
    corroboration: dict[str, float] = field(default_factory=dict)
    skipped_reason: str | None = None
    # NEW: signal classification for repo-level scoring
    has_high_signal: bool = False     # burst / duplicate / email_mismatch
    is_low_signal_only: bool = False  # docs-only / bulk-upload without anomalies
    is_docs_only: bool = False
    is_bulk_upload: bool = False


def score_commit(
    *,
    is_date_manipulated: bool,
    is_bulk_backdated: bool = False,
    is_chronology_jump: bool = False,
    is_predates_repo: bool = False,
    is_backdated: bool = False,
    is_burst: bool = False,
    is_duplicate: bool = False,
    is_empty: bool = False,
    is_email_mismatch: bool = False,
    is_author_committer_mismatch: bool = False,
    is_external_email: bool = False,
    is_bot_commit: bool = False,
    is_bot_email: bool = False,
    is_noreply_allowlisted: bool = False,
    is_docs_only: bool = False,
    is_bulk_upload: bool = False,
    collaborative: bool = False,
    config: ScoringConfig,
) -> CommitScoreBreakdown:
    result = CommitScoreBreakdown()
    result.is_docs_only = is_docs_only
    result.is_bulk_upload = is_bulk_upload
    contributions: dict[str, float] = {}
    corroboration: dict[str, float] = {}

    # High-signal classification (used for repo-level guardrail & multiplier)
    result.has_high_signal = bool(
        is_burst or is_duplicate or is_email_mismatch or is_author_committer_mismatch
    )

    # --- Low-signal docs / bulk upload handling ---
    # Pure docs or "Add files via upload" commits with NO real anomaly are
    # excluded from scoring entirely.
    any_other_signal = (
        is_date_manipulated
        or is_backdated
        or is_burst
        or is_duplicate
        or is_empty
        or is_email_mismatch
        or is_author_committer_mismatch
        or is_external_email
    )

    if (is_docs_only or is_bulk_upload) and not any_other_signal:
        result.skipped_reason = "low_signal_non_code"
        result.is_low_signal_only = True
        return result

    # Bot commits without any strong signal are ignored
    strong_signals = (
        int(is_date_manipulated) + int(is_burst) + int(is_duplicate) + int(is_empty)
    )
    if is_bot_commit and strong_signals == 0:
        result.skipped_reason = "bot_commit_without_strong_signal"
        return result

    w = config.weights

    if is_date_manipulated:
        contributions["date_manipulation"] = w["date_manipulation"]
    elif is_backdated:
        contributions["backdated_simple"] = w["backdated_simple"]

    if is_burst:
        contributions["burst_commits"] = w["burst_commits"]

    if is_duplicate:
        contributions["duplicate_patch"] = w["duplicate_patch"]

    if is_empty:
        contributions["empty_trivial"] = w["empty_trivial"]

    if is_email_mismatch or is_author_committer_mismatch or is_external_email:
        if is_noreply_allowlisted:
            pass
        elif is_bot_email:
            contributions["bot_email"] = w["bot_email"]
        elif is_author_committer_mismatch:
            base = w["email_mismatch"]
            factor = config.collaborative_email_factor if collaborative else 1.0
            contributions["email_mismatch"] = base * factor
        elif is_external_email:
            base = w["email_external"]
            factor = config.collaborative_external_email_factor if collaborative else 1.0
            contributions["email_external"] = base * factor
        elif is_email_mismatch:
            base = w["email_mismatch"]
            factor = config.collaborative_email_factor if collaborative else 1.0
            contributions["email_mismatch"] = base * factor

    base_total = sum(contributions.values())

    # --- Corroboration rules ---
    # Bounded: corroboration points are capped at 50% of base_total (per commit).
    # This prevents stacking from exploding a single commit's score.
    active_signals: set[str] = set()
    if is_date_manipulated:
        active_signals.add("date_manipulation")
    if is_burst:
        active_signals.add("burst_commits")
    if is_duplicate:
        active_signals.add("duplicate_patch")
    if is_empty:
        active_signals.add("empty_trivial")
    if is_email_mismatch or is_author_committer_mismatch:
        active_signals.add("email_mismatch")
    if is_predates_repo:
        active_signals.add("predates_repo")
    if is_chronology_jump:
        active_signals.add("chronology_jump")
    if is_bulk_backdated:
        active_signals.add("bulk_backdated")

    corroboration_limit = base_total * 0.5
    corrob_accum = 0.0
    for rule in config.corroboration:
        if all(sig in active_signals for sig in rule.requires):
            remaining = corroboration_limit - corrob_accum
            if remaining <= 0:
                break
            applied = min(rule.points, remaining)
            corroboration[rule.name] = applied
            corrob_accum += applied

    corrob_total = corrob_accum
    total = base_total + corrob_total

    # --- Strict per-commit cap applied BEFORE summing ---
    if total > config.per_commit_cap:
        total = config.per_commit_cap
        result.capped = True

    result.base_points = round(base_total, 2)
    result.corroboration_points = round(corrob_total, 2)
    result.total_points = round(total, 2)
    result.contributions = {k: round(v, 2) for k, v in contributions.items()}
    result.corroboration = {k: round(v, 2) for k, v in corroboration.items()}
    return result


@dataclass
class RepoScoreResult:
    """Repo-level dampened severity-index score."""
    final_score: float = 0.0
    raw_dampened_score: float = 0.0
    severity_density: float = 0.0
    affected_commits: int = 0
    affected_ratio: float = 0.0
    high_signal_commits: int = 0
    high_signal_ratio: float = 0.0
    corroboration_multiplier: float = 1.0
    guardrail_applied: str | None = None
    low_signal_excluded: int = 0
    bot_skipped: int = 0
    scorable_commits: int = 0


def compute_repo_score(
    commit_scores: list[CommitScoreBreakdown],
    total_commits: int,
    config: ScoringConfig,
) -> RepoScoreResult:
    """Dampened severity-index score.

    formula:
      scorable_commits   = total_commits - (bot-only skipped)
      active_commits     = commits with total_points > 0
      total_normalized   = Σ (commit.total_points / per_commit_cap)
      severity_density   = total_normalized / scorable_commits
      corroboration_mult = 1 + (max-1) × high_signal_ratio
      raw_score          = 100 × √(severity_density) × corroboration_mult
      final_score        = min(100, raw_score)

    Guardrail: if high_signal_commits == 0 and final_score would be ≥
    fraudulent_threshold, cap the score at fraudulent_threshold × guardrail_cap_ratio
    and mark `guardrail_applied = "no_high_signal"`.
    """
    result = RepoScoreResult()

    if total_commits <= 0:
        return result

    active: list[CommitScoreBreakdown] = []
    bot_skipped = 0
    low_signal_excluded = 0

    for cs in commit_scores:
        if cs.skipped_reason == "bot_commit_without_strong_signal":
            bot_skipped += 1
            continue
        if cs.skipped_reason == "low_signal_non_code":
            low_signal_excluded += 1
            continue
        if cs.total_points > 0:
            active.append(cs)

    result.bot_skipped = bot_skipped
    result.low_signal_excluded = low_signal_excluded

    scorable = total_commits - bot_skipped
    result.scorable_commits = scorable
    result.affected_commits = len(active)

    if scorable <= 0 or not active:
        return result

    result.affected_ratio = len(active) / scorable

    total_normalized = 0.0
    high_signal_commits = 0
    for cs in active:
        sev = min(1.0, cs.total_points / config.per_commit_cap) if config.per_commit_cap > 0 else 0.0
        total_normalized += sev
        if cs.has_high_signal:
            high_signal_commits += 1

    result.high_signal_commits = high_signal_commits
    result.high_signal_ratio = high_signal_commits / len(active) if active else 0.0

    result.severity_density = total_normalized / scorable

    # Corroboration multiplier at repo level: high-signal commits amplify the score
    mult_span = config.corroboration_multiplier_max - config.corroboration_multiplier_min
    result.corroboration_multiplier = (
        config.corroboration_multiplier_min + mult_span * result.high_signal_ratio
    )

    raw = 100.0 * (result.severity_density ** 0.5) * result.corroboration_multiplier
    result.raw_dampened_score = round(min(100.0, raw), 2)

    final = result.raw_dampened_score

    # --- Verdict guardrail ---
    # If no high-signal anomalies exist and the score would otherwise be
    # FRAUDULENT, cap it just below the fraudulent threshold and mark the guardrail.
    if high_signal_commits == 0 and final >= config.fraudulent_threshold:
        result.guardrail_applied = "no_high_signal"
        final = round(config.fraudulent_threshold * config.guardrail_cap_ratio, 2)

    result.final_score = round(min(100.0, max(0.0, final)), 2)
    return result


def classify_verdict(
    fraud_score: float,
    config: ScoringConfig,
    has_high_signal: bool = True,
) -> str:
    """Tier classification with the no-high-signal guardrail.

    - FRAUDULENT only when there is at least one high-signal commit
      (email mismatch / burst / duplicate). Otherwise the verdict becomes
      `Needs Review` so reviewers know the score is driven by low-signal
      anomalies only.
    """
    if fraud_score >= config.fraudulent_threshold:
        return "Fraudulent" if has_high_signal else "Needs Review"
    if fraud_score >= config.suspicious_threshold:
        return "Suspicious"
    return "Legitimate"