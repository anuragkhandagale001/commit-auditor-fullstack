import type { AuditReport, ScoreBreakdown as ScoreBreakdownType } from "@/lib/api";
import { Info, Scale, Plus, ShieldAlert } from "lucide-react";

interface Props {
  report: AuditReport;
}

const FACTOR_COLORS: Record<string, string> = {
  date_manipulation: "#ff7b72",
  backdated_simple: "#d29922",
  burst_commits: "#f85149",
  duplicate_patch: "#58a6ff",
  empty_trivial: "#a371f7",
  email_mismatch: "#3fb950",
  email_external: "#2ea043",
  bot_email: "#8b949e",
  none: "#8b949e",
};

function fallbackBreakdown(report: AuditReport): ScoreBreakdownType {
  return {
    profile: report.scoring_profile || "balanced",
    total_commits: report.total_commits,
    calculated_score: report.fraud_score,
    final_score: report.fraud_score,
    collaborative: Boolean(report.collaborative),
    capped_commits: 0,
    factors: [],
    note: "Score breakdown not provided by backend.",
    suspicious_threshold: 8,
    fraudulent_threshold: 25,
    per_commit_cap: 60,
  };
}

export function ScoreBreakdown({ report }: Props) {
  const b = report.score_breakdown || fallbackBreakdown(report);
  const maxPoints = Math.max(1, ...b.factors.map((f) => f.points), 1);
  const corroboration = b.corroboration_points ?? 0;
  const corrobEntries = Object.entries(b.corroboration_breakdown || {});
  const suspiciousTier = b.suspicious_threshold ?? 8;
  const fraudulentTier = b.fraudulent_threshold ?? 25;
  const perCommitCap = b.per_commit_cap ?? 60;

  const affected = b.affected_commits ?? 0;
  const scorable = b.scorable_commits ?? b.total_commits;
  const affectedRatio = b.affected_ratio ?? 0;
  const highSignal = b.high_signal_commits ?? 0;
  const highSignalRatio = b.high_signal_ratio ?? 0;
  const severityDensity = b.severity_density ?? 0;
  const rawDampened = b.raw_dampened_score ?? b.calculated_score ?? b.final_score;
  const multiplier = b.corroboration_multiplier ?? 1.0;
  const guardrail = b.guardrail_applied ?? null;
  const lowSignalExcluded = b.low_signal_excluded ?? 0;
  const botSkipped = b.bot_skipped ?? 0;

  return (
    <div className="border-t border-[#30363d]/70 mt-4 pt-4 space-y-3">
      {/* Header: profile + tier + guardrail chips */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold text-white flex flex-wrap items-center gap-2">
          <Scale className="h-3.5 w-3.5 text-[#58a6ff]" />
          Score Breakdown
          {b.profile ? (
            <span className="text-[10px] uppercase tracking-wide text-[#8b949e] border border-[#30363d] rounded-full px-2.5 py-0.5 leading-none whitespace-nowrap">
              {b.profile}
            </span>
          ) : null}
          {guardrail ? (
            <span
              className="text-[10px] uppercase tracking-wide text-[#d29922] border border-[#d29922]/50 bg-[#d29922]/10 rounded-full px-2.5 py-0.5 leading-none whitespace-nowrap inline-flex items-center gap-1.5"
              title="No high-signal anomalies (burst / duplicate / email) — Fraudulent verdict withheld."
            >
              <ShieldAlert className="h-2.5 w-2.5 shrink-0" />
              Guardrail
            </span>
          ) : null}
        </h4>
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#8b949e]">
          <span>
            Score:{" "}
            <strong className="text-[#c9d1d9]">{b.final_score.toFixed(2)}%</strong>
          </span>
        </div>
      </div>

      {/* The exact formula the backend used */}
      <div className="border border-[#30363d]/70 bg-[#0d1117]/70 rounded px-3 py-2 text-[11px] text-[#8b949e] space-y-1 font-mono leading-relaxed">
        <div>
          <span className="text-[#c9d1d9]">score</span> = min(100, 100 × √(
          <span className="text-[#58a6ff]">severity_density</span>) ×{" "}
          <span className="text-[#3fb950]">corroboration_multiplier</span>)
        </div>
        <div>
          <span className="text-[#58a6ff]">severity_density</span> = Σ min(points ÷{" "}
          {perCommitCap}, 1) ÷{" "}
          <span className="text-[#c9d1d9]">{scorable.toLocaleString()}</span>{" "}
          scorable_commits ={" "}
          <span className="text-[#c9d1d9]">{severityDensity.toFixed(4)}</span>
        </div>
        <div>
          <span className="text-[#3fb950]">corroboration_multiplier</span> = 1 +{" "}
          {(multiplier - 1).toFixed(2)} × high_signal_ratio ={" "}
          <span className="text-[#c9d1d9]">{multiplier.toFixed(2)}</span>
        </div>
        <div>
          result = 100 × √({severityDensity.toFixed(4)}) × {multiplier.toFixed(2)} ={" "}
          <span className="text-[#c9d1d9]">{rawDampened.toFixed(2)}%</span>
        </div>
        {guardrail ? (
          <div className="text-[#d29922]">
            guardrail applied: capped at {b.final_score.toFixed(2)}% (no high-signal
            anomalies)
          </div>
        ) : null}
      </div>

      {/* Coverage stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="border border-[#30363d]/70 bg-[#0d1117]/70 rounded px-2.5 py-2 min-w-0">
          <p className="text-[10px] uppercase tracking-wide text-[#8b949e] truncate">
            Affected commits
          </p>
          <p className="text-xs sm:text-sm font-semibold text-white tabular-nums truncate">
            {affected} / {scorable} ({(affectedRatio * 100).toFixed(1)}%)
          </p>
        </div>
        <div className="border border-[#30363d]/70 bg-[#0d1117]/70 rounded px-2.5 py-2 min-w-0">
          <p className="text-[10px] uppercase tracking-wide text-[#8b949e] truncate">
            High-signal commits
          </p>
          <p
            className={`text-xs sm:text-sm font-semibold tabular-nums truncate ${
              highSignal > 0 ? "text-[#3fb950]" : "text-[#8b949e]"
            }`}
          >
            {highSignal} ({(highSignalRatio * 100).toFixed(1)}%)
          </p>
        </div>
        <div className="border border-[#30363d]/70 bg-[#0d1117]/70 rounded px-2.5 py-2 min-w-0">
          <p className="text-[10px] uppercase tracking-wide text-[#8b949e] truncate">
            Low-signal excluded
          </p>
          <p className="text-xs sm:text-sm font-semibold text-[#8b949e] tabular-nums truncate">
            {lowSignalExcluded}
          </p>
        </div>
        <div className="border border-[#30363d]/70 bg-[#0d1117]/70 rounded px-2.5 py-2 min-w-0">
          <p className="text-[10px] uppercase tracking-wide text-[#8b949e] truncate">
            Bot skipped
          </p>
          <p className="text-xs sm:text-sm font-semibold text-[#8b949e] tabular-nums truncate">
            {botSkipped}
          </p>
        </div>
      </div>

      {/* Corroboration bonus banner */}
      {corroboration > 0 ? (
        <div className="flex flex-wrap items-center gap-2 border border-[#f78166]/40 bg-[#f78166]/[0.07] rounded px-3 py-2">
          <Plus className="h-3.5 w-3.5 text-[#f78166] shrink-0" />
          <span className="inline-flex items-center text-xs font-semibold text-[#f78166] border border-[#f78166]/40 bg-[#f78166]/10 rounded-full px-2.5 py-0.5 leading-none whitespace-nowrap">
            +{corroboration.toFixed(2)} pts corroboration
          </span>
          {corrobEntries.length > 0 ? (
            <span className="text-[11px] text-[#8b949e] break-words leading-snug">
              {corrobEntries
                .map(([k, v]) => `${k.replace(/_/g, " ")} (${v})`)
                .join(" · ")}
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Factor bars — clearer dark track, distinct high-contrast fills */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {b.factors.map((f) => {
          const hasPoints = f.points > 0;
          const pct = hasPoints ? Math.min(100, (f.points / maxPoints) * 100) : 0;
          const color = FACTOR_COLORS[f.key] || "#58a6ff";
          return (
            <div
              key={f.key}
              className={`border rounded px-2.5 py-2 min-w-0 transition-colors ${
                hasPoints
                  ? "border-[#30363d] bg-[#0d1117]/80"
                  : "border-[#30363d]/60 bg-[#0d1117]/50"
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span
                  className={`font-medium truncate ${
                    hasPoints ? "text-[#c9d1d9]" : "text-[#8b949e]"
                  }`}
                >
                  {f.label}
                </span>
                <span
                  className={`font-mono text-[11px] shrink-0 tabular-nums ${
                    hasPoints ? "text-[#c9d1d9]" : "text-[#8b949e]"
                  }`}
                >
                  {f.points.toFixed(2)} pts
                </span>
              </div>

              {/* Track: always visible; fill scales with points */}
              <div className="mt-1.5 h-2 w-full bg-slate-800/90 border border-slate-700/60 rounded-full overflow-hidden">
                {hasPoints ? (
                  <div
                    className="h-full rounded-full transition-all duration-300 ease-out"
                    style={{
                      width: `${Math.max(4, pct)}%`,
                      backgroundColor: color,
                      boxShadow: `0 0 8px ${color}55`,
                    }}
                  />
                ) : null}
              </div>

              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 text-[10px] text-[#8b949e]">
                <span>
                  count: <strong className="text-[#c9d1d9]">{f.raw_count}</strong>
                </span>
                <span>
                  weight: <strong className="text-[#c9d1d9]">{f.weight.toFixed(2)}</strong>
                </span>
                {f.detail ? (
                  <span className="truncate max-w-[180px]">{f.detail}</span>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      {/* Tier markers */}
      <div className="text-[11px] text-[#8b949e] flex flex-wrap gap-x-3 gap-y-1">
        <span>
          <strong className="text-[#c9d1d9]">Tiers:</strong> Suspicious ≥ {suspiciousTier}% ·
          Fraudulent ≥ {fraudulentTier}%
        </span>
        <span>
          <strong className="text-[#c9d1d9]">Per-commit cap:</strong> {perCommitCap} pts
        </span>
        {(b.capped_commits || 0) > 0 ? (
          <span>
            <strong className="text-[#c9d1d9]">Capped commits:</strong> {b.capped_commits}
          </span>
        ) : null}
      </div>

      {b.dampening_applied ? (
        <div className="text-[11px] text-[#8b949e]">
          <strong className="text-[#c9d1d9]">Dampening:</strong> {b.dampening_applied}
        </div>
      ) : null}

      <p className="text-[11px] text-[#8b949e] leading-snug flex items-start gap-1.5">
        <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
        <span>
          {b.note ||
            "Score = 100 × √(severity_density) × corroboration_multiplier, clamped 0–100. High-signal commits (burst, duplicate, email) amplify the score. Without high-signal evidence the Fraudulent verdict is withheld."}
        </span>
      </p>
    </div>
  );
}