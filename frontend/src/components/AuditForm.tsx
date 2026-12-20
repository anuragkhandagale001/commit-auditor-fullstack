import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  Search,
  Loader2,
  AlertTriangle,
  KeyRound,
  ExternalLink,
  GitBranch,
  ShieldAlert,
  Info,
  Check,
  Shield,
  ChevronDown,
  SlidersHorizontal,
  Activity,
} from "lucide-react";
import type { AuditTask, AuditRequest, ScoringProfile, RateLimitInfo } from "@/lib/api";
import { CommitTable } from "./CommitTable";

interface Props {
  startAudit: (data: AuditRequest) => void;
  isStarting: boolean;
  startError: any;
  auditStatus: AuditTask | undefined;
  reset: () => void;
  repoUrl: string;
  setRepoUrl: (val: string) => void;
  urlError: string;
  setUrlError: (val: string) => void;
  githubToken: string;
  setGithubToken: (val: string) => void;
  sampleFilled?: boolean;
  onCancel: () => void;
  isCancelling: boolean;
  rateLimitInfo?: RateLimitInfo | null;
}

const MIN_H = 0.5;
const MAX_H = 48;
const SLIDER_THUMB_PX = 16;

const toSliderPos = (hours: number) => {
  const clamped = Math.min(MAX_H, Math.max(MIN_H, hours));
  return (Math.log(clamped / MIN_H) / Math.log(MAX_H / MIN_H)) * 100;
};

const fromSliderPos = (pos: number) => {
  const raw = MIN_H * Math.pow(MAX_H / MIN_H, pos / 100);
  return raw <= 10 ? Math.round(raw * 2) / 2 : Math.round(raw);
};

const PROFILE_OPTIONS: {
  id: ScoringProfile;
  label: string;
  sub: string;
  title: string;
}[] = [
  { id: "strict", label: "Strict", sub: "Fraud ≥ 18%", title: "Lower thresholds, higher weights" },
  { id: "balanced", label: "Balanced", sub: "Fraud ≥ 25%", title: "Default weights and thresholds" },
  { id: "lenient", label: "Lenient", sub: "Fraud ≥ 35%", title: "Higher thresholds, lower weights" },
];

function formatElapsed(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return `${m}:${String(rem).padStart(2, "0")}`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return `${h}:${String(remM).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function getRepoLabel(url: string): string {
  const cleaned = url.trim().replace(/\/+$/, "");
  const parts = cleaned.split("/").filter(Boolean);
  if (parts.length >= 2) return parts.slice(-2).join("/");
  return cleaned || "Repository";
}

export function AuditForm({
  startAudit,
  isStarting,
  startError,
  auditStatus,
  reset,
  repoUrl,
  setRepoUrl,
  urlError,
  setUrlError,
  githubToken,
  setGithubToken,
  sampleFilled = false,
  onCancel,
  isCancelling,
  rateLimitInfo,
}: Props) {
  const [threshold, setThreshold] = useState(1);
  const [scanMode, setScanMode] = useState<"quick" | "deep">("quick");
  const [maxCommitsPerRepo, setMaxCommitsPerRepo] = useState(100);
  const [includeForks, setIncludeForks] = useState(false);
  const [scoringProfile, setScoringProfile] = useState<ScoringProfile>("balanced");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const startRef = useRef<number | null>(null);

  const isAuditing = Boolean(
    auditStatus && (auditStatus.status === "queued" || auditStatus.status === "running")
  );

  const presets = [0.5, 1, 6, 24];
  const isProfile = /^https?:\/\/github\.com\/[a-zA-Z0-9-_]+\/?$/.test(repoUrl.trim());
  const sliderPos = toSliderPos(threshold);

  useEffect(() => {
    if (!isAuditing) {
      startRef.current = null;
      setElapsedSec(0);
      return;
    }
    if (startRef.current === null) {
      startRef.current = auditStatus?.started_at
        ? new Date(auditStatus.started_at).getTime()
        : Date.now();
    }
    const tick = () => {
      if (startRef.current !== null) {
        setElapsedSec(Math.max(0, Math.floor((Date.now() - startRef.current) / 1000)));
      }
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [isAuditing, auditStatus?.started_at]);

  const partials = auditStatus?.partial_results || [];
  const completedRepos = auditStatus?.completed_repos ?? 0;
  const totalRepos = auditStatus?.total_repos ?? 0;
  const partialCommits = partials.reduce((sum, p) => sum + (p.total_commits || 0), 0);
  const msgRaw = auditStatus?.message || "";
  const analyzingMatch = msgRaw.match(/analyzing[^(]*\((\d+)\/(\d+)\)/i);
  const scannedMatch =
    msgRaw.match(/analyzed? ([\d,]+) commits/i) ||
    msgRaw.match(/scanned ([\d,]+) commits/i);

  const isDeepScan = scanMode === "deep" || partials.some((p) => p.scan_mode === "deep");

  const { stages, activeStageIdx } = useMemo(() => {
    const prog = auditStatus?.progress ?? 0;
    const msg = (auditStatus?.message || "").toLowerCase();
    let st: string[];
    if (isProfile) {
      st = isDeepScan
        ? [
            "Fetching profile & repositories",
            "Cloning repositories & scanning commits",
            "Running deep duplicate & empty commit checks",
            "Compiling findings",
          ]
        : [
            "Fetching profile & repositories",
            "Analyzing commit timestamps & author/committer emails",
            "Compiling findings",
          ];
    } else {
      st = isDeepScan
        ? [
            "Fetching repository metadata",
            "Cloning repository & scanning commits",
            "Running deep duplicate & empty commit checks",
            "Compiling findings",
          ]
        : [
            "Fetching repository metadata",
            "Analyzing commit timestamps & author/committer emails",
            "Compiling findings",
          ];
    }
    let idx = 0;
    if (msg.includes("compiling") || msg.includes("building report") || prog >= 0.95) {
      idx = st.length - 1;
    } else if (prog < 0.08) {
      idx = 0;
    } else if (isDeepScan) {
      if (prog < 0.35 || msg.includes("cloning") || msg.includes("preparing")) {
        idx = 1;
      } else {
        idx = Math.min(st.length - 2, 2);
      }
    } else {
      idx = Math.min(st.length - 2, 1);
    }
    return { stages: st, activeStageIdx: Math.max(0, Math.min(st.length - 1, idx)) };
  }, [isProfile, isDeepScan, auditStatus?.progress, auditStatus?.message]);

  let commitsValue = "…";
  if (analyzingMatch) {
    commitsValue = `${Number(analyzingMatch[1]).toLocaleString()}/${Number(analyzingMatch[2]).toLocaleString()}`;
  } else if (scannedMatch) {
    commitsValue = isProfile ? scannedMatch[1] : `${scannedMatch[1]}/${maxCommitsPerRepo}`;
  } else if (partialCommits > 0) {
    commitsValue = partialCommits.toLocaleString();
  } else if (isDeepScan) {
    commitsValue = isProfile ? "0" : `0/${maxCommitsPerRepo}`;
  }

  const progressPct = Math.max(
    0,
    Math.min(100, Math.round((auditStatus?.progress ?? 0) * 100))
  );
  const repoLabel = getRepoLabel(repoUrl);
  const latestPartial = partials.length > 0 ? partials[partials.length - 1] : null;

  const stats = isProfile
    ? [
        {
          label: "Repositories",
          value: `${completedRepos}/${totalRepos || "…"}`,
          title: `${completedRepos} of ${totalRepos || "?"} repositories completed`,
        },
        {
          label: "Commits scanned",
          value: commitsValue,
          title: `Cap ${maxCommitsPerRepo} commits per repository`,
        },
        { label: "Elapsed", value: formatElapsed(elapsedSec), title: "Elapsed time" },
        { label: "Progress", value: `${progressPct}%`, title: "Overall progress" },
      ]
    : [
        { label: "Repository", value: repoLabel, title: repoLabel },
        {
          label: "Commits scanned",
          value: commitsValue,
          title: `Cap ${maxCommitsPerRepo} commits per repository`,
        },
        { label: "Elapsed", value: formatElapsed(elapsedSec), title: "Elapsed time" },
        { label: "Progress", value: `${progressPct}%`, title: "Overall progress" },
      ];

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (isAuditing || isStarting) return;
    const isValid = /^https?:\/\/github\.com\/[a-zA-Z0-9-_]+\/?([a-zA-Z0-9-_]+\/?)?$/.test(
      repoUrl.trim()
    );
    if (!isValid) {
      setUrlError("Please enter a valid GitHub profile or repository URL.");
      return;
    }
    setUrlError("");
    startAudit({
      repo_url: repoUrl.trim(),
      threshold_hours: threshold,
      scan_mode: scanMode,
      max_commits_per_repo: maxCommitsPerRepo,
      include_forks: isProfile ? includeForks : false,
      scoring_profile: scoringProfile,
      github_token: githubToken.trim() || undefined,
    });
  };

  const isRateLimitError =
    auditStatus?.status === "failed" &&
    (auditStatus.error || "").toLowerCase().includes("rate limit");

  // ----- FAILED / CANCELLED VIEW -----
  if (auditStatus?.status === "failed") {
    const cancelled = (auditStatus.error || "").toLowerCase().includes("cancelled");
    return (
      <div className="border border-[#30363d] bg-[#161b22] rounded-md p-5 sm:p-6 pb-8 sm:pb-10 flex flex-col items-center justify-center space-y-3">
        {cancelled ? (
          <Info className="h-9 w-9 text-[#8b949e]" />
        ) : (
          <AlertTriangle
            className={`h-9 w-9 ${isRateLimitError ? "text-[#d29922]" : "text-[#da3633]"}`}
          />
        )}
        <h2 className="text-base sm:text-lg font-semibold text-white text-center">
          {cancelled
            ? "Audit Cancelled"
            : isRateLimitError
            ? "GitHub API Rate Limit Exceeded"
            : "Audit Failed"}
        </h2>
        <p className="text-xs sm:text-sm text-[#8b949e] max-w-md text-center break-words">
          {cancelled
            ? "The scan was stopped. You can adjust the URL or threshold and start again."
            : auditStatus.error || "Something went wrong while auditing."}
        </p>
        {isRateLimitError && !cancelled ? (
          <div className="w-full max-w-md mt-2">
            <Label
              htmlFor="failed-github-token"
              className="text-xs font-semibold text-[#c9d1d9] mb-1 block"
            >
              Add a GitHub Personal Access Token to raise your limit to 5,000/hr
            </Label>
            <Input
              id="failed-github-token"
              type="password"
              autoComplete="off"
              placeholder="ghp_..."
              value={githubToken}
              onChange={(e) => setGithubToken(e.target.value)}
              className="bg-[#0d1117] border-[#30363d] text-[#c9d1d9] placeholder:text-[#8b949e] focus-visible:ring-1 focus-visible:ring-[#58a6ff] h-10 sm:h-9 text-sm"
            />
          </div>
        ) : null}
        <Button
          onClick={reset}
          variant="outline"
          className="mt-3 min-h-[44px] border-[#30363d] hover:bg-[#21262d] text-white"
        >
          Try Again
        </Button>
      </div>
    );
  }

  // ----- MAIN VIEW -----
  return (
    <div className="w-full border border-[#30363d] bg-[#161b22] rounded-md">
      <div className="border-b border-[#30363d] px-4 sm:px-5 py-3">
        <h2 className="flex items-center gap-2 text-base font-semibold text-white">
          <Search className="text-[#8b949e] h-4 w-4 shrink-0" />
          New Audit
        </h2>
        <p className="text-xs text-[#8b949e] mt-0.5">
          Paste a GitHub profile or repository URL to check for suspicious activity.
        </p>
      </div>

      {/* Active audit progress */}
      {isAuditing && (
        <div className="border-b border-[#30363d] p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2 className="h-4 w-4 animate-spin text-[#58a6ff] shrink-0" />
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-white truncate">
                  {isProfile ? "Auditing profile repositories" : "Auditing repository"}
                </h3>
                <p className="text-[11px] text-[#8b949e] truncate">{repoLabel}</p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onCancel}
              disabled={isCancelling}
              className="min-h-[40px] sm:min-h-[32px] border-[#30363d] text-[#c9d1d9] hover:bg-[#21262d] shrink-0"
            >
              {isCancelling ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Cancelling…
                </>
              ) : (
                "Cancel audit"
              )}
            </Button>
          </div>

          <ol className="space-y-1.5">
            {stages.map((stage, i) => {
              const done = i < activeStageIdx;
              const active = i === activeStageIdx;
              return (
                <li
                  key={stage}
                  className={`flex items-start gap-2 text-xs sm:text-sm transition-colors duration-200 ${
                    active
                      ? "text-white font-medium"
                      : done
                      ? "text-[#8b949e]"
                      : "text-[#8b949e]/70"
                  }`}
                >
                  <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                    {done ? (
                      <Check className="h-3.5 w-3.5 text-[#3fb950]" />
                    ) : active ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#58a6ff]" />
                    ) : (
                      <span className="h-2.5 w-2.5 rounded-full border border-[#30363d]" />
                    )}
                  </span>
                  <span className="leading-snug">{stage}</span>
                </li>
              );
            })}
          </ol>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {stats.map((stat) => (
              <div
                key={stat.label}
                className="border border-[#30363d] bg-[#161b22] rounded px-2.5 py-2 min-w-0"
              >
                <p className="text-[10px] uppercase tracking-wide text-[#8b949e] truncate">
                  {stat.label}
                </p>
                <p
                  className="text-xs sm:text-sm font-semibold text-white tabular-nums truncate"
                  title={stat.title || stat.value}
                >
                  {stat.value}
                </p>
              </div>
            ))}
          </div>

          <div className="w-full bg-[#0d1117] border border-[#30363d] h-2 rounded-full overflow-hidden">
            <div
              className="bg-[#238636] h-full transition-[width] duration-700 ease-out"
              style={{ width: `${Math.max(2, progressPct)}%` }}
            />
          </div>

          <p className="text-[11px] sm:text-xs text-[#8b949e] break-words flex items-start gap-1.5">
            <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span>
              {isProfile && latestPartial
                ? `Last completed: ${latestPartial.repo_name} • `
                : ""}
              {auditStatus?.message || "Preparing audit…"}
            </span>
          </p>

          {partials.length > 0 ? (
            <div className="space-y-3 pt-1">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <h3 className="text-xs sm:text-sm font-semibold text-white flex items-center gap-2">
                  <GitBranch className="h-4 w-4 text-[#58a6ff]" />
                  Repository results (live)
                </h3>
                <span className="text-[11px] sm:text-xs text-[#8b949e]">
                  {partials.length} / {totalRepos > 0 ? totalRepos : partials.length} finished
                </span>
              </div>

              {partials.map((partial) => {
                const isBad = partial.verdict === "Fraudulent";
                const isWarn =
                  partial.verdict === "Suspicious" || partial.verdict === "Needs Review";
                const badgeClass = isBad
                  ? "border-[#da3633] text-[#ff7b72]"
                  : isWarn
                  ? "border-[#d29922] text-[#d29922]"
                  : "border-[#238636] text-[#3fb950]";

                const statItems = [
                  { label: "commits", value: partial.total_commits, accent: "text-[#c9d1d9]" },
                  { label: "flagged", value: partial.suspicious_commits, accent: "text-[#d29922]" },
                  { label: "email", value: partial.email_mismatches, accent: "text-[#da3633]" },
                  { label: "burst", value: partial.burst_commits, accent: "text-[#d29922]" },
                  { label: "dup", value: partial.duplicate_commits, accent: "text-[#58a6ff]" },
                ];

                return (
                  <div
                    key={partial.repo_name}
                    className="border border-[#30363d] bg-[#161b22] rounded-md overflow-hidden"
                  >
                    <div className="border-b border-[#30363d] p-2.5 sm:p-3 flex flex-col gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <a
                          href={partial.repo_url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[#58a6ff] hover:underline font-semibold flex items-center gap-1 break-all text-sm"
                        >
                          {partial.repo_name} <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                        <span
                          className={`inline-flex items-center text-[11px] sm:text-xs border rounded-full px-2.5 py-0.5 leading-none whitespace-nowrap ${badgeClass}`}
                        >
                          {partial.verdict}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[11px] sm:text-xs">
                        {statItems.map((s) => {
                          const zero = s.value === 0;
                          return (
                            <span
                              key={s.label}
                              className={`inline-flex items-baseline gap-1 whitespace-nowrap ${
                                zero ? "text-[#8b949e]/45" : "text-[#8b949e]"
                              }`}
                            >
                              <span
                                className={`font-semibold tabular-nums ${zero ? "" : s.accent}`}
                              >
                                {s.value}
                              </span>
                              <span>{s.label}</span>
                            </span>
                          );
                        })}
                      </div>
                    </div>

                    {partial.error ? (
                      <div className="px-3 py-2 text-xs text-[#ff7b72] flex items-center gap-2 break-words">
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                        Skipped: {partial.error}
                      </div>
                    ) : (partial.suspicious_details?.length || 0) > 0 ? (
                      <CommitTable commits={partial.suspicious_details} />
                    ) : (
                      <div className="px-3 py-2 text-xs text-[#8b949e]">
                        No anomalies found in this repository.
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      )}

      <form onSubmit={handleSubmit} className="p-4 sm:p-5 pb-4 sm:pb-5 space-y-3">
        <fieldset
          disabled={isAuditing || isStarting}
          className={`border-0 p-0 m-0 min-w-0 w-full [min-inline-size:0] space-y-3 ${
            isAuditing ? "opacity-60" : ""
          }`}
        >
          {/* --- ALWAYS VISIBLE: URL input --- */}
          <div className="space-y-1">
            <Label htmlFor="repoUrl" className="text-xs font-semibold text-white">
              GitHub profile or repository URL
            </Label>
            <Input
              id="repoUrl"
              placeholder="https://github.com/psf/requests"
              value={repoUrl}
              onChange={(e) => setRepoUrl(e.target.value)}
              className={`bg-[#0d1117] text-[#c9d1d9] placeholder:text-[#8b949e] focus-visible:ring-1 focus-visible:ring-[#58a6ff] h-11 text-base transition-shadow ${
                urlError
                  ? "border-[#da3633]"
                  : sampleFilled
                  ? "border-[#58a6ff] ring-2 ring-[#58a6ff]/50"
                  : "border-[#30363d]"
              }`}
            />
            {urlError ? (
              <p className="text-xs text-[#da3633]">{urlError}</p>
            ) : sampleFilled ? (
              <p className="text-[11px] text-[#58a6ff]">
                Sample URL filled — click Run Audit to start.
              </p>
            ) : (
              <p className="text-[11px] text-[#8b949e]">
                Paste either a profile URL (checks all public repos) or a single
                repository URL.
              </p>
            )}
          </div>

          {/* --- ADVANCED OPTIONS DISCLOSURE --- */}
          <div>
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="w-full flex items-center justify-between px-2.5 py-2 text-xs font-medium text-[#8b949e] hover:text-white hover:bg-[#21262d] rounded-md border border-transparent hover:border-[#30363d] transition-colors"
            >
              <span className="flex items-center gap-2">
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Advanced options
                <span className="text-[10px] uppercase tracking-wide text-[#8b949e]/70">
                  ({scoringProfile} · {scanMode})
                </span>
              </span>
              <ChevronDown
                className={`h-4 w-4 transition-transform ${
                  showAdvanced ? "rotate-180" : ""
                }`}
              />
            </button>

            {showAdvanced && (
              <div className="mt-3 space-y-4 border-l-2 border-[#30363d] pl-3 ml-1">
                {/* Scan Mode + Commits per repo */}
                <div className="grid gap-3 sm:grid-cols-2 items-stretch">
                  <div className="space-y-1.5 flex flex-col">
                    <Label className="text-xs font-semibold text-white">Scan Mode</Label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setScanMode("quick")}
                        className={`px-2.5 py-1.5 text-xs rounded-md border text-left transition-colors min-h-[44px] sm:min-h-[40px] ${
                          scanMode === "quick"
                            ? "bg-[#1f6feb] border-[#1f6feb] text-white"
                            : "bg-[#21262d] border-[#30363d] text-white hover:border-[#8b949e]"
                        }`}
                      >
                        <div className="font-semibold leading-tight">Quick Scan</div>
                        <div
                          className={`text-[10px] leading-tight ${
                            scanMode === "quick" ? "text-white/90" : "text-[#c9d1d9]"
                          }`}
                        >
                          Fast GitHub API
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setScanMode("deep")}
                        className={`px-2.5 py-1.5 text-xs rounded-md border text-left transition-colors min-h-[44px] sm:min-h-[40px] ${
                          scanMode === "deep"
                            ? "bg-[#1f6feb] border-[#1f6feb] text-white"
                            : "bg-[#21262d] border-[#30363d] text-white hover:border-[#8b949e]"
                        }`}
                      >
                        <div className="font-semibold leading-tight">Deep Audit</div>
                        <div
                          className={`text-[10px] leading-tight ${
                            scanMode === "deep" ? "text-white/90" : "text-[#c9d1d9]"
                          }`}
                        >
                          Clones repo, dup checks
                        </div>
                      </button>
                    </div>
                    <p className="text-[11px] text-[#8b949e] leading-snug">
                      Quick reads commits via GitHub API; Deep clones the repo for duplicate
                      patch checks.
                    </p>
                  </div>

                  <div className="space-y-1.5 flex flex-col">
                    <Label className="text-xs font-semibold text-white">
                      Commits per repo
                    </Label>
                    <div className="flex flex-wrap items-center gap-3 min-h-[40px]">
                      <Input
                        type="number"
                        min={1}
                        max={1000}
                        value={maxCommitsPerRepo}
                        onChange={(e) =>
                          setMaxCommitsPerRepo(Math.max(1, Number(e.target.value) || 1))
                        }
                        className="w-28 h-9 bg-[#0d1117] border-[#30363d] text-center text-[#c9d1d9] text-sm tabular-nums"
                      />
                      <label
                        className={`flex items-center gap-2 text-xs min-h-[36px] select-none ${
                          isProfile
                            ? "text-[#c9d1d9] cursor-pointer"
                            : "text-[#8b949e]/60 cursor-not-allowed"
                        }`}
                        title={
                          !isProfile ? "Applies to profile/organization scans only" : undefined
                        }
                      >
                        <input
                          type="checkbox"
                          checked={isProfile ? includeForks : false}
                          disabled={!isProfile}
                          onChange={(e) => setIncludeForks(e.target.checked)}
                          className="w-4 h-4 accent-[#58a6ff] disabled:opacity-40"
                        />
                        Include forks
                      </label>
                    </div>
                    <p className="text-[11px] text-[#8b949e] leading-snug">
                      {isProfile
                        ? `Scans up to ${maxCommitsPerRepo} latest commits per repository.`
                        : `Scans up to ${maxCommitsPerRepo} latest commits.`}
                    </p>
                  </div>
                </div>

                {/* Threshold */}
                <div className="space-y-2">
                  <div className="flex justify-between items-baseline">
                    <Label className="text-xs font-semibold text-white">
                      Threshold (Hours)
                    </Label>
                    <span className="text-xs font-mono text-[#58a6ff] tabular-nums leading-none">
                      {threshold} h
                    </span>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="relative flex-1 min-w-0 h-5 flex items-center">
                      <div className="relative w-full h-2 bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className="absolute inset-y-0 left-0 bg-[#58a6ff] rounded-full transition-[width] duration-150 ease-out"
                          style={{
                            width: `calc(${SLIDER_THUMB_PX / 2}px + (100% - ${SLIDER_THUMB_PX}px) * ${
                              sliderPos / 100
                            })`,
                          }}
                        />
                      </div>

                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={0.5}
                        value={sliderPos}
                        onChange={(e) => setThreshold(fromSliderPos(Number(e.target.value)))}
                        aria-label="Threshold in hours"
                        className="absolute inset-0 w-full h-full appearance-none bg-transparent cursor-pointer z-10
                          [&::-webkit-slider-runnable-track]:bg-transparent
                          [&::-webkit-slider-thumb]:appearance-none
                          [&::-webkit-slider-thumb]:w-4
                          [&::-webkit-slider-thumb]:h-4
                          [&::-webkit-slider-thumb]:rounded-full
                          [&::-webkit-slider-thumb]:bg-[#58a6ff]
                          [&::-webkit-slider-thumb]:border-2
                          [&::-webkit-slider-thumb]:border-slate-950
                          [&::-webkit-slider-thumb]:shadow
                          [&::-webkit-slider-thumb]:cursor-grab
                          [&::-moz-range-track]:bg-transparent
                          [&::-moz-range-progress]:bg-transparent
                          [&::-moz-range-thumb]:w-4
                          [&::-moz-range-thumb]:h-4
                          [&::-moz-range-thumb]:rounded-full
                          [&::-moz-range-thumb]:bg-[#58a6ff]
                          [&::-moz-range-thumb]:border-2
                          [&::-moz-range-thumb]:border-slate-950
                          [&::-moz-range-thumb]:shadow
                          [&::-moz-range-thumb]:cursor-grab"
                      />
                    </div>

                    <Input
                      type="number"
                      min={MIN_H}
                      max={MAX_H}
                      step={0.5}
                      value={threshold}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (!Number.isNaN(v)) {
                          setThreshold(Math.min(MAX_H, Math.max(MIN_H, v)));
                        }
                      }}
                      className="w-full sm:w-20 h-10 sm:h-8 bg-[#0d1117] border-[#30363d] text-center text-[#c9d1d9] text-sm tabular-nums"
                    />
                  </div>

                  <div className="grid grid-cols-4 sm:flex sm:flex-wrap gap-2">
                    {presets.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setThreshold(p)}
                        className={`py-1.5 sm:py-1 px-2 text-xs rounded-full border text-center transition-colors min-h-[36px] sm:min-h-[30px] tabular-nums ${
                          threshold === p
                            ? "bg-[#1f6feb] border-[#1f6feb] text-white"
                            : "bg-[#21262d] border-[#30363d] text-[#8b949e] hover:border-[#8b949e]"
                        }`}
                      >
                        {p}h
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-[#8b949e] leading-snug">
                    Commits with a timestamp discrepancy larger than this value will be flagged.
                  </p>
                </div>

                {/* Scoring Profile */}
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-white flex flex-wrap items-center gap-2">
                    <Shield className="h-3.5 w-3.5 text-[#f78166]" />
                    Sensitivity
                    <span className="text-[10px] font-normal text-[#8b949e]">
                      Controls verdict thresholds and signal weights
                    </span>
                  </Label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {PROFILE_OPTIONS.map(({ id, label, sub, title }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setScoringProfile(id)}
                        title={title}
                        className={`px-2.5 py-1.5 text-xs rounded-md border text-left transition-colors min-h-[44px] sm:min-h-[40px] ${
                          scoringProfile === id
                            ? "bg-[#1f6feb] border-[#1f6feb] text-white"
                            : "bg-[#21262d] border-[#30363d] text-white hover:border-[#8b949e]"
                        }`}
                      >
                        <div className="font-semibold leading-tight">{label}</div>
                        <div
                          className={`text-[10px] leading-tight ${
                            scoringProfile === id ? "text-white/90" : "text-[#c9d1d9]"
                          }`}
                        >
                          {sub}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Optional PAT */}
                <div className="space-y-1">
                  <Label
                    htmlFor="githubToken"
                    className="text-xs font-semibold text-white flex items-center gap-1.5"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-[#58a6ff]" />
                    GitHub Personal Access Token (optional)
                  </Label>
                  <Input
                    id="githubToken"
                    type="password"
                    autoComplete="off"
                    placeholder="ghp_..."
                    value={githubToken}
                    onChange={(e) => setGithubToken(e.target.value)}
                    className="bg-[#0d1117] border-[#30363d] text-[#c9d1d9] placeholder:text-[#8b949e] focus-visible:ring-1 focus-visible:ring-[#58a6ff] h-10 sm:h-9 text-sm"
                  />
                  <p className="text-[11px] text-[#8b949e] leading-snug">
                    Raises GitHub API limit from 60/hr to 5,000/hr. Leave blank for public
                    unauthenticated scans.{" "}
                    <a
                      href="https://github.com/settings/tokens"
                      target="_blank"
                      rel="noreferrer"
                      className="text-[#58a6ff] hover:underline"
                    >
                      Create a token
                    </a>
                  </p>
                </div>

                {/* API quota meter */}
                {rateLimitInfo ? (
                  <div
                    className={`flex items-center gap-2 border rounded-md px-3 py-2 text-xs transition-colors ${
                      rateLimitInfo.remaining < 10
                        ? "border-[#da3633] bg-[#da3633]/10 text-[#da3633]"
                        : "border-[#30363d] bg-[#0d1117] text-[#8b949e]"
                    }`}
                  >
                    <Activity
                      className={`h-3.5 w-3.5 shrink-0 ${
                        rateLimitInfo.remaining < 10 ? "text-[#da3633]" : "text-[#3fb950]"
                      }`}
                    />
                    <span>GitHub API quota:</span>
                    <strong className="font-mono tabular-nums">
                      {rateLimitInfo.remaining}/{rateLimitInfo.limit}
                    </strong>
                    <span className="text-[10px] uppercase tracking-wide opacity-70">
                      {rateLimitInfo.authenticated ? "authenticated" : "unauthenticated"}
                    </span>
                  </div>
                ) : null}

                {/* ─── NEW: Server-side limits (read-only) ─────────────────── */}
                <div className="space-y-1.5 border-t border-[#30363d]/60 pt-3">
                  <p className="text-[10px] uppercase tracking-wide text-[#8b949e]/70 flex items-center gap-1.5">
                    <Info className="h-3 w-3" />
                    Server-side limits
                    <span className="normal-case tracking-normal text-[10px] text-[#8b949e]/60">
                      — not editable from here
                    </span>
                  </p>
                  <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-[#8b949e]">
                    <li className="flex justify-between gap-2">
                      <span>API cache TTL</span>
                      <span className="font-mono tabular-nums text-[#c9d1d9]">5 min</span>
                    </li>
                    <li className="flex justify-between gap-2">
                      <span>Result cache TTL</span>
                      <span className="font-mono tabular-nums text-[#c9d1d9]">5 min</span>
                    </li>
                    <li className="flex justify-between gap-2">
                      <span>GitHub API timeout</span>
                      <span className="font-mono tabular-nums text-[#c9d1d9]">12 s</span>
                    </li>
                    <li className="flex justify-between gap-2">
                      <span>Burst window</span>
                      <span className="font-mono tabular-nums text-[#c9d1d9]">
                        10 min · ≥15 commits
                      </span>
                    </li>
                  </ul>
                </div>
              </div>
            )}
          </div>

          {isRateLimitError ? (
            <div className="p-2.5 bg-[#d29922]/10 border border-[#d29922]/30 text-[#d29922] text-xs rounded-md flex items-start gap-2">
              <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span className="break-words">
                GitHub API rate limit exceeded. Add a Personal Access Token or try again
                later.
              </span>
            </div>
          ) : null}

          {startError ? (
            <div className="p-2.5 bg-[#da3633]/10 border border-[#da3633]/30 text-[#ff7b72] text-xs rounded-md break-words">
              Error starting audit. Please check your connection and try again.
            </div>
          ) : null}

          {/* --- ALWAYS VISIBLE: Run Audit button --- */}
          <div className="flex justify-stretch sm:justify-end pt-0.5">
            <Button
              type="submit"
              disabled={isStarting || isAuditing || !repoUrl}
              className="w-full sm:w-auto min-h-[44px] bg-[#238636] hover:bg-[#2ea043] text-white border border-[#2ea043]/50 font-semibold px-8 text-sm"
            >
              {isStarting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Submitting...
                </>
              ) : isAuditing ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Auditing...
                </>
              ) : (
                "Run Audit"
              )}
            </Button>
          </div>
        </fieldset>
      </form>
    </div>
  );
}