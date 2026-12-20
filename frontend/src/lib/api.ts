import axios from "axios";

export type ScanMode = "quick" | "deep";

export type ScoringProfile = "strict" | "balanced" | "lenient";

export interface AuditRequest {
  repo_url: string;
  threshold_hours: number;
  max_commits?: number | null;
  scan_mode?: ScanMode;
  max_commits_per_repo?: number | null;
  include_forks?: boolean;
  scoring_profile?: ScoringProfile;
  github_token?: string | null;
}

// ---- Per-commit score breakdown (nested on SuspiciousCommit) ----------------

export interface CommitScoreBreakdown {
  total_points?: number;
  base_points?: number;
  corroboration_points?: number;
  capped?: boolean;
  contributions?: Record<string, number>;
  corroboration?: Record<string, number>;
  skipped_reason?: string | null;
  has_high_signal?: boolean;
  is_low_signal_only?: boolean;
  is_docs_only?: boolean;
  is_bulk_upload?: boolean;
}

export interface SuspiciousCommit {
  commit_hash: string;
  short_hash: string;
  repo_name: string;
  author: string;
  author_email: string;
  committer?: string;
  committer_email?: string;
  author_date: string;
  committer_date: string;
  time_gap_hours: number;
  message: string;
  is_duplicate: boolean;
  is_email_mismatch: boolean;
  is_author_committer_mismatch?: boolean;
  is_external_email?: boolean;
  is_bot_email?: boolean;
  is_bot_commit?: boolean;
  is_burst?: boolean;
  is_backdated?: boolean;
  is_empty?: boolean;
  is_date_manipulated?: boolean;
  is_bulk_backdated?: boolean;
  is_chronology_jump?: boolean;
  is_predates_repo?: boolean;
  date_manip_signals?: string[];
  score_points?: number;
  score_breakdown?: CommitScoreBreakdown | null;
}

// ---- Repo-level score factor & breakdown -----------------------------------

export interface ScoreFactor {
  key: string;
  label: string;
  raw_count: number;
  weight: number;
  points: number;
  detail?: string | null;
  corroboration?: number;
}

export interface ScoreBreakdown {
  profile?: string;
  raw_weighted_points?: number;
  total_commits: number;
  calculated_score: number;
  final_score: number;
  collaborative: boolean;
  dampening_applied?: string | null;
  cap_applied?: number | null;
  capped_commits: number;
  corroboration_points?: number;
  corroboration_breakdown?: Record<string, number>;
  factors: ScoreFactor[];
  note?: string | null;
  suspicious_threshold?: number;
  fraudulent_threshold?: number;
  per_commit_cap?: number;
  affected_commits?: number;
  affected_ratio?: number;
  scorable_commits?: number;
  high_signal_commits?: number;
  high_signal_ratio?: number;
  total_normalized_severity?: number;
  severity_density?: number;
  raw_dampened_score?: number;
  corroboration_multiplier?: number;
  guardrail_applied?: string | null;
  low_signal_excluded?: number;
  bot_skipped?: number;
}

// ---- Repo partial (streamed during profile scans) -------------------------

export interface RepoAuditPartial {
  repo_name: string;
  repo_url: string;
  total_commits: number;
  suspicious_commits: number;
  fraud_score: number;
  verdict: string;
  suspicious_details: SuspiciousCommit[];
  gap_distribution: Record<string, number>;
  email_mismatches: number;
  author_committer_email_mismatches?: number;
  external_email_commits?: number;
  bot_email_commits?: number;
  bot_commits?: number;
  burst_commits: number;
  duplicate_commits: number;
  date_manipulation_commits?: number;
  bulk_backdated_commits?: number;
  chronology_jumps?: number;
  truncated: boolean;
  error: string | null;
  scan_mode: string;
  first_commit_date?: string | null;
  last_commit_date?: string | null;
  distinct_authors?: number;
  collaborative?: boolean;
  score_breakdown?: ScoreBreakdown | null;
  scoring_profile?: string;
  has_high_signal?: boolean;
}

// ---- Final audit report ---------------------------------------------------

export interface AuditReport {
  repo_url: string;
  repo_name: string;
  default_branch: string | null;
  total_commits: number;
  suspicious_commits: number;
  fraud_score: number;
  verdict: string;
  threshold_hours: number;
  suspicious_details: SuspiciousCommit[];
  gap_distribution: Record<string, number>;
  first_commit_date: string | null;
  last_commit_date: string | null;
  scanned_commits: number;
  truncated: boolean;
  duration_seconds: number;
  scanned_repositories: string[];
  email_mismatches: number;
  author_committer_email_mismatches?: number;
  external_email_commits?: number;
  bot_email_commits?: number;
  bot_commits?: number;
  burst_commits: number;
  duplicate_commits: number;
  date_manipulation_commits?: number;
  bulk_backdated_commits?: number;
  chronology_jumps?: number;
  distinct_authors?: number;
  collaborative?: boolean;
  avatar_url: string | null;
  owner_login: string | null;
  owner_name: string | null;
  score_breakdown?: ScoreBreakdown | null;
  scoring_profile?: string;
  scan_mode?: string; 
  has_high_signal?: boolean;
}

// ---- Task envelope returned by polling ------------------------------------

export interface AuditTask {
  task_id: string;
  status: "queued" | "running" | "completed" | "failed";
  progress: number;
  message: string | null;
  result: AuditReport | null;
  error: string | null;
  created_at?: string;
  started_at?: string | null;
  finished_at?: string | null;
  partial_results?: RepoAuditPartial[];
  completed_repos?: number;
  total_repos?: number;
  rate_limit_remaining?: number | null;
  rate_limit_limit?: number | null;
  rate_limit_reset?: number | null;
}

// ---- Rate-limit info ------------------------------------------------------

export interface RateLimitInfo {
  remaining: number;
  limit: number;
  reset?: number | null;
  authenticated: boolean;
}

// ---- Axios instance & API helpers -----------------------------------------

const api = axios.create({
  baseURL: "/api",
  headers: { "Content-Type": "application/json" },
});

export const startAudit = async (payload: AuditRequest) => {
  const { data } = await api.post<{ task_id: string }>("/audit", payload);
  return data;
};

export const getAuditStatus = async (taskId: string) => {
  const { data } = await api.get<AuditTask>(`/audit/${taskId}`);
  return data;
};

export const cancelAudit = async (taskId: string) => {
  const { data } = await api.post(`/audit/${taskId}/cancel`);
  return data;
};

export const getRateLimit = async (token?: string) => {
  const params = token ? { token } : {};
  const { data } = await api.get<RateLimitInfo>("/rate-limit", { params });
  return data;
};