import { useState } from "react";
import type { AuditReport, SuspiciousCommit } from "@/lib/api";
import { CommitTable } from "./CommitTable";
import { FraudChart } from "./FraudChart";
import { UserAvatar } from "./UserAvatar";
import { ScoreBreakdown } from "./ScoreBreakdown";
import {
  GitCommit,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  AlertCircle,
  Zap,
  Copy,
  Clock,
  Search,
  ExternalLink,
  GitBranch,
  Info,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { Input } from "@/components/ui/input";

function formatRepoCount(n: number): string {
  return `${n} ${n === 1 ? "repo" : "repos"}`;
}

interface PlainVerdict {
  label: string;
  takeaway: string;
  Icon: typeof ShieldCheck;
  containerClass: string;
  iconClass: string;
  textClass: string;
}

function plainVerdict(verdict: string): PlainVerdict {
  switch (verdict) {
    case "Fraudulent":
      return {
        label: "High Risk",
        takeaway:
          "Multiple high-signal anomalies were detected. Review the evidence before trusting this commit history.",
        Icon: ShieldX,
        containerClass: "border-[#da3633] bg-[#da3633]/10",
        iconClass: "text-[#da3633]",
        textClass: "text-[#ff7b72]",
      };
    case "Needs Review":
      return {
        label: "Needs Review",
        takeaway:
          "Some unusual patterns were found, but not enough strong evidence to confidently call this fraudulent.",
        Icon: ShieldAlert,
        containerClass: "border-[#58a6ff] bg-[#58a6ff]/10",
        iconClass: "text-[#58a6ff]",
        textClass: "text-[#79c0ff]",
      };
    case "Suspicious":
      return {
        label: "Needs Review",
        takeaway:
          "A few commits look unusual — check the evidence before drawing conclusions.",
        Icon: ShieldAlert,
        containerClass: "border-[#d29922] bg-[#d29922]/10",
        iconClass: "text-[#d29922]",
        textClass: "text-[#e3b341]",
      };
    default:
      return {
        label: "Looks Normal",
        takeaway:
          "No significant anomalies were found in the scanned commit history.",
        Icon: ShieldCheck,
        containerClass: "border-[#238636] bg-[#238636]/10",
        iconClass: "text-[#3fb950]",
        textClass: "text-[#3fb950]",
      };
  }
}

function coverageNote(report: AuditReport): string {
  const repos = report.scanned_repositories?.length || 0;
  const total = report.total_commits.toLocaleString();

  let base: string;
  if (repos > 1) {
    base = `Checked ${repos} public repositories and ${total} commits. Private or organization-only activity isn't visible.`;
  } else if (repos === 1) {
    base = `Checked ${report.scanned_repositories[0]} (${total} commits). Private branches, forks, and unmerged PRs aren't included.`;
  } else {
    base = `Checked ${total} commits.`;
  }

  const lowSignal = report.score_breakdown?.low_signal_excluded || 0;
  const bots = report.score_breakdown?.bot_skipped || 0;
  const extras: string[] = [];
  if (lowSignal > 0) {
    extras.push(`${lowSignal} routine commit${lowSignal > 1 ? "s" : ""} (docs / file uploads)`);
  }
  if (bots > 0) {
    extras.push(`${bots} bot-only commit${bots > 1 ? "s" : ""}`);
  }
  if (extras.length > 0) {
    base += ` ${extras.join(" and ")} were checked but excluded from risk scoring.`;
  }
  return base;
}

function topFindings(report: AuditReport): string[] {
  const out: string[] = [];
  const dm = report.date_manipulation_commits || 0;
  if (dm > 0) {
    out.push(
      `${dm} commit${dm > 1 ? "s" : ""} ${
        dm > 1 ? "have" : "has"
      } timestamps that appear manipulated (backdated, bulk upload, or predating the repo).`
    );
  }
  const bursts = report.burst_commits || 0;
  if (bursts > 0) {
    out.push(
      `${bursts} commit${bursts > 1 ? "s" : ""} were committed within minutes of each other — an automation or bot pattern.`
    );
  }
  const dups = report.duplicate_commits || 0;
  if (dups > 0) {
    out.push(
      `${dups} commit${dups > 1 ? "s" : ""} repeat${dups > 1 ? "" : "s"} the same code change as an earlier commit.`
    );
  }
  const emailDiffs =
    (report.author_committer_email_mismatches || 0) +
    (report.external_email_commits || 0);
  if (emailDiffs > 0) {
    out.push(
      `${emailDiffs} commit${emailDiffs > 1 ? "s" : ""} use${
        emailDiffs > 1 ? "" : "s"
      } different author/committer emails (common in open-source PRs, but worth reviewing).`
    );
  }
  if (out.length === 0) {
    out.push(
      "No backdated commits, burst pushes, duplicate code, or email anomalies were detected."
    );
  }
  return out.slice(0, 3);
}

function isRoutine(commit: SuspiciousCommit): boolean {
  const b = commit.score_breakdown;
  if (!b) return false;
  if (b.is_low_signal_only) return true;
  if (b.skipped_reason === "low_signal_non_code") return true;
  return Boolean(b.is_docs_only || b.is_bulk_upload);
}

export function Dashboard({
  report,
  onReset,
}: {
  report: AuditReport;
  onReset: () => void;
}) {
  const [showTechnical, setShowTechnical] = useState(false);
  const [showRoutine, setShowRoutine] = useState(false);
  const [searchFilter, setSearchFilter] = useState("");
  const [showBotCommits, setShowBotCommits] = useState(true);

  const pv = plainVerdict(report.verdict);
  const coverage = coverageNote(report);
  const findings = topFindings(report);

  const maxGap = report.suspicious_details?.length
    ? Math.max(...report.suspicious_details.map((c) => Math.abs(c.time_gap_hours)))
    : 0;

  const isProfileScan =
    report.repo_name.toLowerCase().includes("profile") ||
    !/^https?:\/\/github\.com\/[^/]+\/[^/]+\/?$/.test(report.repo_url);

  const scannedRepoCount = report.scanned_repositories?.length || 0;
  const allDetails = report.suspicious_details || [];

  const routineCount = allDetails.filter(isRoutine).length;

  const visibleByRoutine = showRoutine
    ? allDetails
    : allDetails.filter((c) => !isRoutine(c));

  const botCount = visibleByRoutine.filter((c) => c.is_bot_commit).length;
  const visibleByBot = showBotCommits
    ? visibleByRoutine
    : visibleByRoutine.filter((c) => !c.is_bot_commit);

  const filteredDetails = visibleByBot.filter(
    (c) =>
      c.message.toLowerCase().includes(searchFilter.toLowerCase()) ||
      c.short_hash.toLowerCase().includes(searchFilter.toLowerCase()) ||
      c.author.toLowerCase().includes(searchFilter.toLowerCase()) ||
      (c.repo_name || "").toLowerCase().includes(searchFilter.toLowerCase()) ||
      (c.author_email || "").toLowerCase().includes(searchFilter.toLowerCase()) ||
      (c.committer_email || "").toLowerCase().includes(searchFilter.toLowerCase())
  );

  const groupedCommits = filteredDetails.reduce((acc, commit) => {
    const repo = commit.repo_name || "Unknown Repository";
    if (!acc[repo]) acc[repo] = [];
    acc[repo].push(commit);
    return acc;
  }, {} as Record<string, SuspiciousCommit[]>);

  const displayName = report.owner_name || report.owner_login || report.repo_name;
  const handle = report.owner_login ? `@${report.owner_login}` : "";

  const acDiffCount = report.author_committer_email_mismatches || 0;
  const extCount = report.external_email_commits || 0;
  const botEmailCount = report.bot_email_commits || 0;
  const totalEmailDiff = acDiffCount + extCount;

  return (
    <div className="space-y-5 sm:space-y-6 pb-16 sm:pb-28">
      {/* ---------- Report header ---------- */}
      <div className="flex items-start gap-3 sm:gap-4 min-w-0">
        <UserAvatar
          src={report.avatar_url}
          name={displayName}
          login={report.owner_login}
          size="md"
        />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg sm:text-xl font-semibold text-white break-all leading-tight">
              {report.repo_name}
            </h1>
            {isProfileScan && scannedRepoCount > 0 ? (
              <span className="text-xs bg-[#0d1117] text-[#8b949e] px-2.5 py-0.5 rounded-full border border-[#30363d] whitespace-nowrap">
                {formatRepoCount(scannedRepoCount)}
              </span>
            ) : null}
            {report.collaborative ? (
              <span
                className="text-xs bg-[#0d1117] text-[#58a6ff] px-2.5 py-0.5 rounded-full border border-[#30363d] whitespace-nowrap"
                title="Multiple contributors detected — standalone email differences are low-weight."
              >
                Collaborative
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2 mt-1">
            {handle ? (
              <span className="text-xs text-[#8b949e] break-all">{handle}</span>
            ) : null}
            {handle ? <span className="text-xs text-[#8b949e]">•</span> : null}
            <a
              href={report.repo_url}
              target="_blank"
              rel="noreferrer"
              className="text-xs text-[#58a6ff] hover:underline flex items-center gap-1"
            >
              Open on GitHub <ExternalLink className="h-3 w-3 shrink-0" />
            </a>
            <span className="text-xs text-[#8b949e]">•</span>
            <span className="text-xs text-[#8b949e]">
              Finished in {report.duration_seconds}s
            </span>
          </div>
        </div>
      </div>

      {/* ---------- EXECUTIVE SUMMARY (ANCHOR) ---------- */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 sm:gap-4">
        {/* Verdict card — visual anchor */}
        <div
          className={`border-2 rounded-lg p-5 sm:p-6 lg:col-span-1 flex flex-col shadow-lg shadow-black/20 ${pv.containerClass}`}
        >
          <div className="flex items-center gap-2 mb-2">
            <pv.Icon className={`h-5 w-5 ${pv.iconClass}`} />
            <span
              className={`text-[10px] uppercase tracking-wider ${pv.iconClass} opacity-80`}
            >
              Verdict
            </span>
          </div>
          <div className={`text-2xl sm:text-3xl font-bold ${pv.textClass}`}>
            {pv.label}
          </div>
          <p className="text-xs sm:text-sm text-[#c9d1d9] mt-2 leading-snug">
            {pv.takeaway}
          </p>
          <div className="mt-3 pt-3 border-t border-inherit/30 text-[11px] text-[#8b949e]">
            <span>
              Confidence:{" "}
              <strong className="text-[#c9d1d9]">
                {report.fraud_score.toFixed(1)}%
              </strong>{" "}
              risk score
            </span>
          </div>
        </div>

        {/* Findings + coverage card — lighter than verdict */}
        <div className="border border-[#30363d] bg-[#161b22] rounded-md p-4 sm:p-5 lg:col-span-2 flex flex-col">
          <div className="flex items-start gap-2 mb-3">
            <Info className="h-3.5 w-3.5 text-[#8b949e] shrink-0 mt-0.5" />
            <p className="text-[11px] sm:text-xs text-[#8b949e] leading-snug">
              {coverage}
            </p>
          </div>

          <h3 className="text-sm font-semibold text-white mb-2">What we found</h3>
          <ul className="space-y-2">
            {findings.map((f, i) => (
              <li
                key={i}
                className="flex items-start gap-2 text-xs sm:text-sm text-[#c9d1d9] leading-snug"
              >
                <ChevronRight className="h-3.5 w-3.5 text-[#58a6ff] shrink-0 mt-0.5" />
                <span>{f}</span>
              </li>
            ))}
          </ul>

          {report.total_commits > 0 ? (
            <div className="mt-3 pt-3 border-t border-[#30363d] flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#8b949e]">
              <span>
                <strong className="text-[#c9d1d9]">
                  {report.total_commits.toLocaleString()}
                </strong>{" "}
                commits checked
              </span>
              <span>
                <strong className="text-[#c9d1d9]">
                  {report.suspicious_commits.toLocaleString()}
                </strong>{" "}
                flagged
              </span>
              {routineCount > 0 ? (
                <span>
                  <strong className="text-[#c9d1d9]">{routineCount}</strong> routine
                  commits hidden
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {/* ---------- TECHNICAL DETAILS (de-emphasized, collapsed) ---------- */}
      <div className="border border-[#30363d]/70 bg-[#161b22]/70 rounded-md overflow-hidden">
        <button
          type="button"
          onClick={() => setShowTechnical((v) => !v)}
          aria-expanded={showTechnical}
          className="w-full flex items-center justify-between px-4 py-3 text-sm font-semibold text-white hover:bg-[#21262d]/60 transition-colors"
        >
          <span className="flex items-center gap-2">
            <ChevronDown
              className={`h-4 w-4 text-[#8b949e] transition-transform ${
                showTechnical ? "rotate-180" : ""
              }`}
            />
            Technical Audit Details
            <span className="text-[11px] font-normal text-[#8b949e]">
              — scoring math, per-commit evidence, and raw data
            </span>
          </span>
          <span className="text-[11px] font-normal text-[#8b949e] hidden sm:inline">
            {showTechnical ? "Hide" : "Show"}
          </span>
        </button>

        {showTechnical && (
          <div className="border-t border-[#30363d]/70 p-3 sm:p-4 space-y-5">
            {/* KPI cards — de-emphasized */}
            <div className="grid gap-3 sm:gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
              <div className="border border-[#30363d]/70 bg-[#0d1117]/70 rounded-md overflow-hidden min-w-0">
                <div className="flex flex-row items-center justify-between p-3 border-b border-[#30363d]/70">
                  <h3 className="text-xs font-semibold text-[#8b949e]">Commits Scanned</h3>
                  <GitCommit className="h-4 w-4 text-[#8b949e] shrink-0" />
                </div>
                <div className="p-4">
                  <div className="text-xl sm:text-2xl font-bold text-white">
                    {report.total_commits.toLocaleString()}
                  </div>
                </div>
              </div>

              <div className="border border-[#30363d]/70 bg-[#0d1117]/70 rounded-md overflow-hidden min-w-0">
                <div className="flex flex-row items-center justify-between p-3 border-b border-[#30363d]/70">
                  <h3 className="text-xs font-semibold text-[#8b949e]">Flagged Commits</h3>
                  <ShieldAlert className="h-4 w-4 text-[#d29922] shrink-0" />
                </div>
                <div className="p-4">
                  <div className="text-xl sm:text-2xl font-bold text-[#d29922]">
                    {report.suspicious_commits.toLocaleString()}
                  </div>
                </div>
              </div>

              <div className="border border-[#30363d]/70 bg-[#0d1117]/70 rounded-md overflow-hidden min-w-0">
                <div className="flex flex-row items-center justify-between p-3 border-b border-[#30363d]/70">
                  <h3 className="text-xs font-semibold text-[#8b949e]">Max Discrepancy</h3>
                  <Clock className="h-4 w-4 text-[#da3633] shrink-0" />
                </div>
                <div className="p-4">
                  <div className="text-xl sm:text-2xl font-bold text-white">
                    {maxGap.toFixed(1)}h
                  </div>
                </div>
              </div>

              <div className="border border-[#30363d]/70 bg-[#0d1117]/70 rounded-md overflow-hidden min-w-0">
                <div className="flex flex-row items-center justify-between p-3 border-b border-[#30363d]/70">
                  <h3 className="text-xs font-semibold text-[#8b949e]">Fraud Score</h3>
                  <span className="text-xs font-semibold text-[#8b949e]">%</span>
                </div>
                <div className="p-4">
                  <div className="text-xl sm:text-2xl font-bold text-white">
                    {report.fraud_score}%
                  </div>
                </div>
              </div>
            </div>

            {/* Sub-stats */}
            <div className="grid gap-3 sm:gap-4 grid-cols-1 md:grid-cols-2 lg:grid-cols-4 items-stretch">
              <div className="border border-[#30363d]/70 bg-[#0d1117]/70 rounded-md p-3.5 sm:p-4 md:col-span-2 lg:col-span-2 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <p className="text-xs font-semibold text-[#8b949e]">
                      Email Differences
                    </p>
                    <AlertCircle className="h-4 w-4 text-[#da3633]/60 shrink-0" />
                  </div>
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <p className="text-lg sm:text-xl font-bold text-[#da3633]">
                      {totalEmailDiff}
                    </p>
                    <p className="text-[11px] text-[#8b949e]">
                      Author/committer: {acDiffCount} • External: {extCount} • Bot emails:{" "}
                      {botEmailCount}
                    </p>
                  </div>
                </div>
                <p className="text-[11px] text-[#8b949e] mt-2 leading-snug flex items-start gap-1">
                  <Info className="h-3 w-3 shrink-0 mt-0.5" />
                  Common in open-source PRs, rebases, and GitHub noreply setups; standalone
                  mismatches are low-weight.
                </p>
              </div>

              <div className="border border-[#30363d]/70 bg-[#0d1117]/70 rounded-md p-3.5 sm:p-4 flex items-center justify-between min-w-0">
                <div>
                  <p className="text-xs font-semibold text-[#8b949e]">Burst Commits</p>
                  <p className="text-lg sm:text-xl font-bold text-[#d29922]">
                    {report.burst_commits || 0}
                  </p>
                </div>
                <Zap className="h-5 w-5 sm:h-6 sm:w-6 text-[#d29922]/50 shrink-0" />
              </div>

              <div className="border border-[#30363d]/70 bg-[#0d1117]/70 rounded-md p-3.5 sm:p-4 flex items-center justify-between min-w-0">
                <div>
                  <p className="text-xs font-semibold text-[#8b949e]">Duplicate Patches</p>
                  <p className="text-lg sm:text-xl font-bold text-[#58a6ff]">
                    {report.duplicate_commits || 0}
                  </p>
                </div>
                <Copy className="h-5 w-5 sm:h-6 sm:w-6 text-[#58a6ff]/50 shrink-0" />
              </div>
            </div>

            {/* Commit Integrity */}
            <div className="border border-[#30363d]/70 bg-[#161b22]/70 rounded-md overflow-hidden">
              <div className="border-b border-[#30363d]/70 p-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">Commit Integrity</h3>
                <span className="text-xs text-[#8b949e]">
                  Score {report.fraud_score}% · {report.verdict}
                </span>
              </div>
              <div className="p-3 sm:p-4">
                <FraudChart report={report} />
                <ScoreBreakdown report={report} />
              </div>
            </div>

            {/* Flagged commits */}
            <div className="space-y-3 sm:space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h2 className="text-base sm:text-lg font-semibold text-white flex items-center gap-2">
                  Flagged Commits
                  <span className="bg-[#30363d] text-[#c9d1d9] text-xs font-medium px-2.5 py-0.5 rounded-full">
                    {filteredDetails.length}
                  </span>
                  {botCount > 0 ? (
                    <span className="text-xs text-[#8b949e] font-normal">
                      ({botCount} bot{botCount === 1 ? "" : "s"})
                    </span>
                  ) : null}
                </h2>
                <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
                  {routineCount > 0 ? (
                    <label className="flex items-center gap-2 text-xs text-[#8b949e] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showRoutine}
                        onChange={(e) => setShowRoutine(e.target.checked)}
                        className="w-4 h-4 accent-[#58a6ff]"
                      />
                      Show routine/low-signal ({routineCount})
                    </label>
                  ) : null}
                  {botCount > 0 ? (
                    <label className="flex items-center gap-2 text-xs text-[#8b949e] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showBotCommits}
                        onChange={(e) => setShowBotCommits(e.target.checked)}
                        className="w-4 h-4 accent-[#58a6ff]"
                      />
                      Show bot commits
                    </label>
                  ) : null}
                  <div className="relative w-full sm:w-64">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#8b949e]" />
                    <Input
                      placeholder="Filter commits or emails..."
                      value={searchFilter}
                      onChange={(e) => setSearchFilter(e.target.value)}
                      className="pl-8 h-10 sm:h-8 bg-[#0d1117] border-[#30363d] text-xs text-[#c9d1d9] focus-visible:ring-1 focus-visible:ring-[#58a6ff]"
                    />
                  </div>
                </div>
              </div>

              {filteredDetails.length === 0 ? (
                <div className="border border-[#30363d]/70 bg-[#161b22]/70 rounded-md p-6 sm:p-8 text-center text-xs sm:text-sm text-[#8b949e]">
                  No flagged commits found matching your filter.
                </div>
              ) : isProfileScan ? (
                Object.entries(groupedCommits).map(([repoName, commits]) => (
                  <div
                    key={repoName}
                    className="border border-[#30363d]/70 bg-[#0d1117]/60 rounded-md overflow-hidden"
                  >
                    <div className="border-b border-[#30363d]/70 bg-[#0d1117]/40 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <GitBranch className="h-3.5 w-3.5 text-[#8b949e] shrink-0" />
                        <a
                          href={`https://github.com/${repoName}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[#58a6ff] hover:underline font-semibold flex items-center gap-1 text-sm break-all"
                        >
                          {repoName} <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                        <span className="bg-[#30363d] text-[#c9d1d9] text-xs font-medium px-2.5 py-0.5 rounded-full whitespace-nowrap">
                          {commits.length} flagged
                        </span>
                      </div>
                    </div>
                    <CommitTable commits={commits} />
                  </div>
                ))
              ) : (
                <div className="border border-[#30363d]/70 bg-[#0d1117]/60 rounded-md overflow-hidden">
                  <CommitTable commits={filteredDetails} />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}