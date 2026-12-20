"""Repo-level score breakdown produced from per-commit scoring."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from app.core.scoring import (
    CommitScoreBreakdown,
    ScoringConfig,
    compute_repo_score,
)

@dataclass
class ScoreFactor:
    key: str
    label: str
    raw_count: int = 0
    weight: float = 0.0
    points: float = 0.0
    detail: str | None = None
    corroboration: float = 0.0

@dataclass
class ScoreBreakdown:
    # Existing fields
    profile: str = "balanced"
    total_commits: int = 0
    calculated_score: float = 0.0
    final_score: float = 0.0
    collaborative: bool = False
    dampening_applied: str | None = None
    cap_applied: float | None = None
    capped_commits: int = 0
    corroboration_points: float = 0.0
    corroboration_breakdown: dict[str, float] = field(default_factory=dict)
    factors: list[ScoreFactor] = field(default_factory=list)
    note: str | None = None
    suspicious_threshold: float = 8.0
    fraudulent_threshold: float = 25.0
    per_commit_cap: float = 60.0

    # NEW: dampened severity-index formula fields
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
    # Legacy field kept for backwards compatibility with old UIs
    raw_weighted_points: float = 0.0


_LABELS = {
    "date_manipulation": "Date Manipulation",
    "backdated_simple": "Isolated Backdate",
    "burst_commits": "Burst Commits",
    "duplicate_patch": "Duplicate Patches",
    "empty_trivial": "Empty / Trivial",
    "email_mismatch": "Email Differences",
    "email_external": "External Contributor Email",
    "bot_email": "Bot Email",
}

_DETAILS = {
    "date_manipulation": "Strong manipulation signal (predates repo / chronology / bulk backdate)",
    "backdated_simple": "Isolated offset; could be rebase / cherry-pick",
    "burst_commits": "15+ commits within 10 min; scripted signature",
    "duplicate_patch": "Identical meaningful patch reapplied",
    "empty_trivial": "--allow-empty / whitespace-only change",
    "email_mismatch": "Author ≠ committer / owner email",
    "email_external": "Contributor email in collaborative repo",
    "bot_email": "[bot] / known automation address",
}


def compute_score_breakdown(
    details: list[Any],
    total: int,
    collaborative: bool,
    threshold_hours: float,
    config: ScoringConfig,
    commit_breakdowns: list[CommitScoreBreakdown] | None = None,
) -> ScoreBreakdown:
    """Build the repo ScoreBreakdown using the dampened severity-index formula."""
    if total <= 0:
        return ScoreBreakdown(
            profile=config.profile,
            total_commits=0,
            collaborative=collaborative,
            suspicious_threshold=config.suspicious_threshold,
            fraudulent_threshold=config.fraudulent_threshold,
            per_commit_cap=config.per_commit_cap,
            note="No commits scanned.",
        )

    if commit_breakdowns is None:
        commit_breakdowns = []
        for d in details:
            cb = getattr(d, "score_breakdown", None)
            if isinstance(cb, CommitScoreBreakdown):
                commit_breakdowns.append(cb)
            else:
                from app.core.scoring import score_commit
                commit_breakdowns.append(
                    score_commit(
                        is_date_manipulated=bool(getattr(d, "is_date_manipulated", False)),
                        is_bulk_backdated=bool(getattr(d, "is_bulk_backdated", False)),
                        is_chronology_jump=bool(getattr(d, "is_chronology_jump", False)),
                        is_predates_repo=bool(getattr(d, "is_predates_repo", False)),
                        is_backdated=bool(getattr(d, "is_backdated", False)),
                        is_burst=bool(getattr(d, "is_burst", False)),
                        is_duplicate=bool(getattr(d, "is_duplicate", False)),
                        is_empty=bool(getattr(d, "is_empty", False)),
                        is_email_mismatch=bool(getattr(d, "is_email_mismatch", False)),
                        is_author_committer_mismatch=bool(getattr(d, "is_author_committer_mismatch", False)),
                        is_external_email=bool(getattr(d, "is_external_email", False)),
                        is_bot_commit=bool(getattr(d, "is_bot_commit", False)),
                        is_bot_email=bool(getattr(d, "is_bot_email", False)),
                        collaborative=collaborative,
                        config=config,
                    )
                )

    # Aggregate per-factor data
    totals_by_rule: dict[str, float] = {}
    counts_by_rule: dict[str, int] = {}
    corrob_by_rule: dict[str, float] = {}
    corroboration_total = 0.0
    capped_commits = 0

    for cb in commit_breakdowns:
        if cb.skipped_reason:
            continue
        if cb.capped:
            capped_commits += 1
        for key, pts in cb.contributions.items():
            totals_by_rule[key] = totals_by_rule.get(key, 0.0) + pts
            counts_by_rule[key] = counts_by_rule.get(key, 0) + 1
        for key, pts in cb.corroboration.items():
            corrob_by_rule[key] = corrob_by_rule.get(key, 0.0) + pts
            corroboration_total += pts

    # Compute the repo-level dampened score
    repo_score = compute_repo_score(commit_breakdowns, total, config)

    def _factor(key: str) -> ScoreFactor:
        count = counts_by_rule.get(key, 0)
        pts = totals_by_rule.get(key, 0.0)
        weight = config.weights.get(key, 0.0)
        eff_weight = round(pts / count, 2) if count > 0 else weight
        return ScoreFactor(
            key=key,
            label=_LABELS.get(key, key.replace("_", " ").title()),
            raw_count=count,
            weight=eff_weight,
            points=round(pts, 2),
            detail=_DETAILS.get(key),
        )

    factors: list[ScoreFactor] = []
    factor_order = [
        "date_manipulation",
        "backdated_simple",
        "burst_commits",
        "duplicate_patch",
        "empty_trivial",
        "email_mismatch",
        "email_external",
        "bot_email",
    ]
    for key in factor_order:
        if counts_by_rule.get(key, 0) > 0:
            factors.append(_factor(key))

    if not factors:
        factors.append(
            ScoreFactor(
                key="none",
                label="No suspicious commits",
                raw_count=0,
                weight=0.0,
                points=0.0,
                detail=f"gap > {threshold_hours}h",
            )
        )

    # Dampening text
    dampening_parts: list[str] = []
    if collaborative:
        dampening_parts.append(
            f"collaborative repo: email weight × {config.collaborative_email_factor:g}"
        )
    if repo_score.bot_skipped > 0:
        dampening_parts.append(
            f"{repo_score.bot_skipped} bot commit(s) excluded from standalone risk"
        )
    if repo_score.low_signal_excluded > 0:
        dampening_parts.append(
            f"{repo_score.low_signal_excluded} low-signal docs/bulk upload commit(s) excluded"
        )
    if repo_score.guardrail_applied == "no_high_signal":
        dampening_parts.append(
            "guardrail: no high-signal (burst/duplicate/email) — Fraudulent verdict withheld"
        )

    # Formula note — matches backend exactly
    note_parts = [
        f"Profile: {config.profile}.",
        f"Formula: score = 100 × √(severity_density) × corroboration_multiplier, clamped 0–100.",
        f"severity_density = Σ(min(points / {config.per_commit_cap:g}, 1)) ÷ scorable_commits.",
        f"scorable_commits = total − bot-only skipped = {repo_score.scorable_commits:,}.",
        f"corroboration_multiplier = 1 + {config.corroboration_multiplier_max - 1:.2f} × high_signal_ratio "
        f"(high_signal = {repo_score.high_signal_commits}).",
    ]
    if repo_score.guardrail_applied == "no_high_signal":
        note_parts.append(
            f"Guardrail: no high-signal evidence (burst / duplicate / author-committer email) "
            f"→ verdict downgraded to Needs Review; score capped at "
            f"{config.fraudulent_threshold * config.guardrail_cap_ratio:.1f}%."
        )

    return ScoreBreakdown(
        profile=config.profile,
        total_commits=total,
        calculated_score=repo_score.raw_dampened_score,
        final_score=repo_score.final_score,
        collaborative=collaborative,
        dampening_applied="; ".join(dampening_parts) if dampening_parts else None,
        cap_applied=None,
        capped_commits=capped_commits,
        corroboration_points=round(corroboration_total, 2),
        corroboration_breakdown={k: round(v, 2) for k, v in corrob_by_rule.items()},
        factors=factors,
        note=" ".join(note_parts),
        suspicious_threshold=config.suspicious_threshold,
        fraudulent_threshold=config.fraudulent_threshold,
        per_commit_cap=config.per_commit_cap,
        # New severity-index fields
        affected_commits=repo_score.affected_commits,
        affected_ratio=round(repo_score.affected_ratio, 4),
        scorable_commits=repo_score.scorable_commits,
        high_signal_commits=repo_score.high_signal_commits,
        high_signal_ratio=round(repo_score.high_signal_ratio, 4),
        total_normalized_severity=round(
            repo_score.severity_density * repo_score.scorable_commits, 4
        ),
        severity_density=round(repo_score.severity_density, 4),
        raw_dampened_score=repo_score.raw_dampened_score,
        corroboration_multiplier=round(repo_score.corroboration_multiplier, 4),
        guardrail_applied=repo_score.guardrail_applied,
        low_signal_excluded=repo_score.low_signal_excluded,
        bot_skipped=repo_score.bot_skipped,
        raw_weighted_points=round(sum(cb.total_points for cb in commit_breakdowns if not cb.skipped_reason), 2),
    )