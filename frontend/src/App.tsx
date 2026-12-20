import { memo, useCallback, useEffect, useState } from "react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { useAudit } from "@/hooks/useAudit";
import { AuditForm } from "@/components/AuditForm";
import { Dashboard } from "@/components/Dashboard";
import { AuditHistory } from "@/components/AuditHistory";
import { DetectionRules } from "@/components/DetectionRules";
import { Shield, History, Settings } from "lucide-react";
import type { AuditReport } from "@/lib/api";
import { getRateLimit } from "@/lib/api";
import { Tabs, TabList, Tab, TabPanels, TabPanel } from "@/components/ui/Tabs";

const queryClient = new QueryClient();
const TOKEN_STORAGE_KEY = "commit_auditor_github_token";
const HISTORY_STORAGE_KEY = "audit_history";

const MemoAuditForm = memo(AuditForm);
const MemoDashboard = memo(Dashboard);
const MemoAuditHistory = memo(AuditHistory);
const MemoDetectionRules = memo(DetectionRules);

const TABS = [
  { id: "new-audit", label: "New Audit", Icon: Shield },
  { id: "history", label: "Audit History", Icon: History },
  { id: "rules", label: "Detection Rules", Icon: Settings },
] as const;

const SAMPLE_URLS = [
  "https://github.com/psf/requests",
  "https://github.com/facebook/react",
];

const HowItWorksCard = memo(function HowItWorksCard({
  repoUrl,
  onSampleClick,
}: {
  repoUrl: string;
  onSampleClick: (url: string) => void;
}) {
  return (
    <div className="border border-[#30363d] bg-[#161b22] rounded-md p-4 sm:p-6">
      <h2 className="text-base sm:text-lg font-semibold text-white mb-3 sm:mb-4">
        How it works
      </h2>
      <div className="space-y-3 sm:space-y-4 text-xs sm:text-sm text-[#8b949e]">
        <p>
          Commit Auditor compares each commit's{" "}
          <strong className="text-white">Author Date</strong> and{" "}
          <strong className="text-white">Committer Date</strong>, then checks for bot
          bursts, email mismatches, and duplicate patches.
        </p>
        <p>
          A large discrepancy means code was written at one time but committed much
          later — often used to fake contribution graphs.
        </p>
        <div className="h-px w-full bg-[#30363d] my-3 sm:my-4" />
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold text-white">Try a sample:</h3>
          <span className="text-[10px] text-slate-400">Click to fill URL</span>
        </div>
        <div className="flex flex-col gap-2.5">
          {SAMPLE_URLS.map((url) => {
            const isSelected = repoUrl === url;
            return (
              <button
                key={url}
                type="button"
                onClick={() => onSampleClick(url)}
                className={`group flex flex-wrap items-center justify-between gap-2 w-full text-left px-3 py-2.5 rounded-md border transition-colors min-h-[44px] cursor-pointer ${
                  isSelected
                    ? "border-[#58a6ff] bg-[#58a6ff]/10 text-[#58a6ff]"
                    : "border-transparent hover:border-[#30363d] hover:bg-[#21262d] text-[#58a6ff]"
                }`}
                title={`Click to fill ${url}`}
              >
                <span className="min-w-0 flex-1 truncate text-xs" title={url}>
                  {url}
                </span>
                <span
                  className={`text-[10px] shrink-0 transition-opacity ${
                    isSelected
                      ? "text-[#58a6ff] opacity-100"
                      : "text-[#8b949e] opacity-0 group-hover:opacity-100"
                  }`}
                >
                  {isSelected ? "Filled" : "Fill"}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
});

function CommitAuditorApp() {
  const {
    startAudit,
    isStarting,
    startError,
    auditStatus,
    reset,
    cancelAudit,
    isCancelling,
  } = useAudit();

  const [activeTab, setActiveTab] = useState("new-audit");
  const [repoUrl, setRepoUrl] = useState("");
  const [urlError, setUrlError] = useState("");
  const [historyReport, setHistoryReport] = useState<AuditReport | null>(null);
  const [sampleFilled, setSampleFilled] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);

  const [githubToken, setGithubTokenState] = useState<string>(() => {
    try {
      return localStorage.getItem(TOKEN_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  });

  const [debouncedToken, setDebouncedToken] = useState(githubToken);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedToken(githubToken.trim()), 400);
    return () => clearTimeout(timer);
  }, [githubToken]);

  const setGithubToken = useCallback((val: string) => {
    setGithubTokenState(val);
    try {
      if (val.trim()) {
        localStorage.setItem(TOKEN_STORAGE_KEY, val);
      } else {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
  }, []);

  const { data: rateLimitInfo } = useQuery({
    queryKey: ["github-rate-limit", debouncedToken],
    queryFn: () => getRateLimit(debouncedToken || undefined),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });

  const report = historyReport || auditStatus?.result || null;

  // True while an audit is queued/running (form shows its loading state).
  const isAuditing =
    auditStatus?.status === "queued" || auditStatus?.status === "running";

  useEffect(() => {
    if (auditStatus?.status === "completed" && auditStatus.result) {
      const newReport = auditStatus.result;
      try {
        const existing = localStorage.getItem(HISTORY_STORAGE_KEY);
        let history: any[] = existing ? JSON.parse(existing) : [];
        if (!Array.isArray(history)) history = [];

        const filtered = history.filter((item: any) => {
          const rep = item?.report || item;
          if (!rep) return false;
          return !(
            rep.repo_url === newReport.repo_url &&
            rep.threshold_hours === newReport.threshold_hours &&
            rep.total_commits === newReport.total_commits
          );
        });

        const entry = {
          audited_at: new Date().toISOString(),
          report: newReport,
        };
        filtered.unshift(entry);
        localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(filtered.slice(0, 10)));
        setHistoryVersion((v) => v + 1);
      } catch {
        // ignore
      }
    }
  }, [auditStatus]);

  const handleReset = useCallback(() => {
    reset();
    setHistoryReport(null);
    setRepoUrl("");
    setUrlError("");
    setSampleFilled(false);
  }, [reset]);

  const handleRepoUrlChange = useCallback(
    (val: string) => {
      setRepoUrl(val);
      setUrlError("");
      if (sampleFilled) setSampleFilled(false);
    },
    [sampleFilled]
  );

  const handleSampleClick = useCallback((url: string) => {
    setRepoUrl(url);
    setUrlError("");
    setHistoryReport(null);
    setActiveTab("new-audit");
    setSampleFilled(true);

    setTimeout(() => {
      const el = document.getElementById("repoUrl") as HTMLInputElement | null;
      if (el) {
        const prefersReduced =
          typeof window !== "undefined" &&
          window.matchMedia &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        el.scrollIntoView({
          behavior: prefersReduced ? "auto" : "smooth",
          block: "center",
        });
        el.focus();
      }
    }, 60);
  }, []);

  const handleHistorySelect = useCallback((historicalReport: AuditReport) => {
    setHistoryReport(historicalReport);
    setSampleFilled(false);
    setActiveTab("new-audit");
  }, []);

  const handleTabChange = useCallback(
    (next: string) => {
      if (next === "new-audit" && report) {
        handleReset();
      }
      setActiveTab(next);
    },
    [report, handleReset]
  );

  return (
    <div className="min-h-screen bg-[#0d1117] text-[#c9d1d9] flex flex-col font-sans">
      {/* Header — simplified: logo + title only. Rate-limit meter moved to Advanced options. */}
      <header className="bg-[#161b22] border-b border-[#30363d] py-3 px-3 sm:px-4 md:px-8 flex items-center justify-between gap-3 sticky top-0 z-20">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <img
            src="/logo.png"
            alt="Logo"
            className="h-8 w-8 rounded-full bg-white shrink-0"
          />
          <span className="font-semibold text-base sm:text-lg text-white truncate">
            Commit Auditor
          </span>
        </div>
      </header>

      <main className="flex-1 max-w-6xl mx-auto w-full px-3 sm:px-4 md:px-8 py-5 sm:py-8 pb-28 sm:pb-36">
        <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full">
          <TabList className="mb-5">
            {TABS.map(({ id, label, Icon }) => (
              <Tab key={id} value={id} icon={<Icon className="w-4 h-4 shrink-0" />}>
                {label}
              </Tab>
            ))}
          </TabList>

          <TabPanels>
            <TabPanel value="new-audit">
              {!report ? (
                <div className="flex flex-col lg:flex-row-reverse gap-8 lg:gap-8">
                  <div className={`w-full ${isAuditing ? "" : "lg:w-2/3"} min-w-0`}>
                    <MemoAuditForm
                      startAudit={startAudit}
                      isStarting={isStarting}
                      startError={startError}
                      auditStatus={auditStatus}
                      reset={handleReset}
                      repoUrl={repoUrl}
                      setRepoUrl={handleRepoUrlChange}
                      urlError={urlError}
                      setUrlError={setUrlError}
                      githubToken={githubToken}
                      setGithubToken={setGithubToken}
                      sampleFilled={sampleFilled}
                      onCancel={cancelAudit}
                      isCancelling={isCancelling}
                      rateLimitInfo={rateLimitInfo ?? null}
                    />
                  </div>

                  {!isAuditing && (
                    <aside className="w-full lg:w-1/3 shrink-0 pt-2 lg:pt-0">
                      <HowItWorksCard
                        repoUrl={repoUrl}
                        onSampleClick={handleSampleClick}
                      />
                    </aside>
                  )}
                </div>
              ) : (
                <MemoDashboard report={report} onReset={handleReset} />
              )}
            </TabPanel>

            <TabPanel value="history">
              <MemoAuditHistory
                onSelect={handleHistorySelect}
                refreshKey={historyVersion}
              />
            </TabPanel>

            <TabPanel value="rules">
              <MemoDetectionRules />
            </TabPanel>
          </TabPanels>
        </Tabs>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <CommitAuditorApp />
    </QueryClientProvider>
  );
}