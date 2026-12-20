import { useEffect, useRef, useState } from "react";
import type { AuditReport } from "@/lib/api";
import { format } from "date-fns";
import {
  History,
  ArrowRight,
  Trash2,
  ExternalLink,
  Clock,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Search,
  Undo2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface Props {
  onSelect: (report: AuditReport) => void;
  refreshKey?: number;
}

interface HistoryEntry {
  audited_at: string;
  report: AuditReport;
}

const STORAGE_KEY = "audit_history";
const UNDO_TIMEOUT_MS = 6000;

function formatRepoCount(n: number): string {
  return `${n} ${n === 1 ? "repo" : "repos"}`;
}

function formatScanMode(mode?: string | null): string {
  if (!mode) return "—";
  const m = mode.toLowerCase();
  if (m === "quick") return "Quick";
  if (m === "deep") return "Deep";
  return mode.charAt(0).toUpperCase() + mode.slice(1);
}

function formatSensitivity(profile?: string | null): string {
  if (!profile) return "—";
  const p = profile.toLowerCase();
  if (p === "strict" || p === "balanced" || p === "lenient") {
    return p.charAt(0).toUpperCase() + p.slice(1);
  }
  return profile.charAt(0).toUpperCase() + profile.slice(1);
}

function getRepoCount(report: AuditReport): number {
  const count = report.scanned_repositories?.length ?? 0;
  return count > 0 ? count : 1;
}

function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item: any) => {
        if (item && item.report) {
          return {
            audited_at: item.audited_at || new Date().toISOString(),
            report: item.report as AuditReport,
          };
        }
        return {
          audited_at: item.last_commit_date || new Date().toISOString(),
          report: item as AuditReport,
        };
      })
      .filter((e) => e.report && e.report.repo_url);
  } catch {
    return [];
  }
}

export function AuditHistory({ onSelect, refreshKey = 0 }: Props) {
  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory());
  const [query, setQuery] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [undoSnapshot, setUndoSnapshot] = useState<HistoryEntry[]>([]);
  const [showUndoToast, setShowUndoToast] = useState(false);
  const undoTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setHistory(loadHistory());
  }, [refreshKey]);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current !== null) {
        window.clearTimeout(undoTimerRef.current);
      }
    };
  }, []);

  const removeEntry = (index: number) => {
    const next = history.filter((_, i) => i !== index);
    setHistory(next);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  };

  const confirmClearAll = () => {
    const snapshot = history;
    setUndoSnapshot(snapshot);
    setHistory([]);
    localStorage.removeItem(STORAGE_KEY);
    setConfirmClear(false);
    setShowUndoToast(true);

    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
    }
    undoTimerRef.current = window.setTimeout(() => {
      setShowUndoToast(false);
      setUndoSnapshot([]);
      undoTimerRef.current = null;
    }, UNDO_TIMEOUT_MS);
  };

  const undoClear = () => {
    if (undoSnapshot.length > 0) {
      setHistory(undoSnapshot);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(undoSnapshot));
    }
    setShowUndoToast(false);
    setUndoSnapshot([]);
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
  };

  const q = query.trim().toLowerCase();
  const indexedFiltered = history
    .map((entry, idx) => ({ entry, idx }))
    .filter(({ entry }) => {
      if (!q) return true;
      const r = entry.report;
      const scanLabel = formatScanMode(r.scan_mode).toLowerCase();
      const sensLabel = formatSensitivity(r.scoring_profile).toLowerCase();
      return (
        r.repo_name.toLowerCase().includes(q) ||
        r.verdict.toLowerCase().includes(q) ||
        (r.repo_url || "").toLowerCase().includes(q) ||
        (r.scan_mode || "").toLowerCase().includes(q) ||
        (r.scoring_profile || "").toLowerCase().includes(q) ||
        scanLabel.includes(q) ||
        sensLabel.includes(q)
      );
    });

  const emptyState = history.length === 0;

  return (
    <div className="relative">
      {/* Undo toast */}
      {showUndoToast ? (
        <div className="fixed bottom-4 right-4 z-50 max-w-[calc(100vw-2rem)]">
          <div className="flex items-center gap-3 border border-[#30363d] bg-[#161b22] text-[#c9d1d9] rounded-md px-3.5 py-2.5 shadow-lg">
            <span className="text-xs sm:text-sm">Audit history cleared</span>
            <Button
              variant="outline"
              size="sm"
              onClick={undoClear}
              className="min-h-[32px] border-[#30363d] hover:bg-[#21262d] text-[#58a6ff]"
            >
              <Undo2 className="h-3.5 w-3.5 mr-1.5" /> Undo
            </Button>
          </div>
        </div>
      ) : null}

      {emptyState ? (
        <div className="border border-[#30363d] bg-[#161b22] rounded-md p-8 sm:p-12 mb-12 pb-16 flex flex-col items-center justify-center text-[#8b949e]">
          <History className="h-10 w-10 sm:h-12 sm:w-12 mb-4 opacity-50" />
          <h2 className="text-base sm:text-lg font-semibold text-white mb-1">
            No Audit History
          </h2>
          <p className="text-xs sm:text-sm text-center max-w-md">
            Run an audit to save it locally here. Recent scans include their target URL,
            timestamp, threshold, mode, sensitivity, repo count, and risk score so you can
            reload them instantly.
          </p>
        </div>
      ) : (
        <div className="space-y-4 mb-12 pb-16">
          {/* Header + search + clear */}
          <div className="flex flex-col gap-3 border-b border-[#30363d] pb-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base sm:text-lg font-semibold text-white">
                  Recent Audits
                </h2>
                <p className="text-xs sm:text-sm text-[#8b949e]">
                  Stored locally in your browser ({history.length} saved).
                </p>
              </div>

              {!confirmClear ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmClear(true)}
                  className="w-full sm:w-auto min-h-[40px] sm:min-h-[32px] border-[#30363d] text-[#8b949e] hover:text-white hover:bg-[#21262d]"
                >
                  <Trash2 className="h-3.5 w-3.5 mr-1.5" /> Clear
                </Button>
              ) : (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <span className="text-xs text-[#d29922]">
                    Clear all {history.length} saved audit{history.length === 1 ? "" : "s"}?
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={confirmClearAll}
                    className="min-h-[40px] sm:min-h-[32px] border-[#da3633] bg-[#da3633]/10 text-[#ff7b72] hover:bg-[#da3633]/20"
                  >
                    Yes, clear
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setConfirmClear(false)}
                    className="min-h-[40px] sm:min-h-[32px] text-[#8b949e] hover:text-white hover:bg-[#21262d]"
                  >
                    Cancel
                  </Button>
                </div>
              )}
            </div>

            {/* Filter */}
            <div className="relative w-full sm:max-w-sm">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#8b949e]" />
              <Input
                placeholder="Filter by repo, verdict, mode, or sensitivity..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="pl-8 h-9 bg-[#0d1117] border-[#30363d] text-xs text-[#c9d1d9] placeholder:text-[#8b949e] focus-visible:ring-1 focus-visible:ring-[#58a6ff]"
              />
            </div>
          </div>

          {indexedFiltered.length === 0 ? (
            <div className="border border-[#30363d] bg-[#161b22] rounded-md p-6 sm:p-8 text-center text-xs sm:text-sm text-[#8b949e]">
              No saved audits match "{query}".
            </div>
          ) : (
            <div className="border border-[#30363d] bg-[#161b22] rounded-md overflow-hidden">
              {indexedFiltered.map(({ entry, idx }) => {
                const r = entry.report;
                const isFraud = r.verdict === "Fraudulent";
                const isSusp =
                  r.verdict === "Suspicious" || r.verdict === "Needs Review";
                const VerdictIcon = isFraud
                  ? ShieldX
                  : isSusp
                  ? ShieldAlert
                  : ShieldCheck;
                const verdictClass = isFraud
                  ? "text-[#ff7b72] border-[#da3633]"
                  : isSusp
                  ? "text-[#d29922] border-[#d29922]"
                  : "text-[#3fb950] border-[#238636]";

                let auditedLabel = entry.audited_at;
                try {
                  auditedLabel = format(new Date(entry.audited_at), "MMM d, yyyy HH:mm");
                } catch {
                  // keep raw
                }

                const repoCount = getRepoCount(r);
                const scanLabel = formatScanMode(r.scan_mode);
                const sensLabel = formatSensitivity(r.scoring_profile);

                return (
                  <div
                    key={`${r.repo_url}-${idx}`}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 sm:p-4 border-b border-[#30363d] last:border-0 hover:bg-[#21262d] transition-colors"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={`h-9 w-9 rounded-full bg-[#0d1117] border flex items-center justify-center shrink-0 ${verdictClass}`}
                      >
                        <VerdictIcon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-white text-sm sm:text-base break-all">
                            {r.repo_name}
                          </p>
                          <span
                            className={`text-[10px] uppercase border rounded-full px-2 py-0.5 inline-flex items-center leading-none whitespace-nowrap ${verdictClass}`}
                          >
                            {r.verdict} • {r.fraud_score}%
                          </span>
                        </div>

                        {/* Metadata row: Threshold, Mode, Sensitivity */}
                        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                          <span className="inline-flex items-center text-[10px] text-[#8b949e] border border-[#30363d] rounded px-1.5 py-0.5 whitespace-nowrap leading-none">
                            Threshold: {r.threshold_hours}h
                          </span>
                          <span
                            className="inline-flex items-center text-[10px] text-[#8b949e] border border-[#30363d] rounded px-1.5 py-0.5 whitespace-nowrap leading-none"
                            title={
                              r.scan_mode
                                ? `Scan mode used: ${r.scan_mode}`
                                : "Scan mode not recorded for this audit (legacy entry)"
                            }
                          >
                            Mode: {scanLabel}
                          </span>
                          <span
                            className="inline-flex items-center text-[10px] text-[#8b949e] border border-[#30363d] rounded px-1.5 py-0.5 whitespace-nowrap leading-none"
                            title={
                              r.scoring_profile
                                ? `Sensitivity profile used: ${r.scoring_profile}`
                                : "Sensitivity not recorded for this audit (legacy entry)"
                            }
                          >
                            Sensitivity: {sensLabel}
                          </span>
                        </div>

                        <p className="text-xs text-[#8b949e] mt-1.5">
                          {r.total_commits.toLocaleString()} commits •{" "}
                          <span className="text-[#d29922]">
                            {r.suspicious_commits} flagged
                          </span>{" "}
                          • {formatRepoCount(repoCount)}
                        </p>

                        <p className="text-[11px] text-[#8b949e] flex flex-wrap items-center gap-1 mt-1">
                          <Clock className="h-3 w-3 shrink-0" /> Audited {auditedLabel}
                          <span className="mx-1">•</span>
                          <a
                            href={r.repo_url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[#58a6ff] hover:underline inline-flex items-center gap-0.5 break-all"
                          >
                            GitHub <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                          </a>
                        </p>
                      </div>
                    </div>

                    {/* Action row — anchored with separation on mobile, inline on desktop */}
                    <div className="flex items-center justify-end gap-2 shrink-0 mt-3 pt-2.5 border-t border-slate-800/70 sm:mt-0 sm:pt-0 sm:border-t-0">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onSelect(r)}
                        className="px-2 py-1.5 min-h-[40px] sm:min-h-[32px] shrink-0 text-[#58a6ff] hover:text-white hover:bg-[#30363d]"
                      >
                        Inspect{" "}
                        <ArrowRight className="ml-1.5 h-3.5 w-3.5 shrink-0" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => removeEntry(idx)}
                        className="px-2 py-1.5 min-h-[40px] sm:min-h-[32px] shrink-0 text-[#8b949e] hover:text-[#ff7b72] hover:bg-[#30363d]"
                        aria-label="Delete audit entry"
                      >
                        <Trash2 className="h-3.5 w-3.5 shrink-0" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}