import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { SuspiciousCommit } from "@/lib/api";
import { format } from "date-fns";

const FLAG_PILL_CLASS =
  "inline-flex items-center border text-[10px] font-medium leading-none px-2.5 py-0.5 rounded-full whitespace-nowrap";

const SCORE_PILL_CLASS =
  "inline-flex items-center border border-[#f78166]/50 bg-[#f78166]/10 text-[#f78166] text-[10px] font-semibold leading-none px-2.5 py-0.5 rounded-full whitespace-nowrap tabular-nums";

const CORROB_PILL_CLASS =
  "inline-flex items-center border border-[#3fb950]/50 bg-[#3fb950]/10 text-[#3fb950] text-[10px] font-semibold leading-none px-2.5 py-0.5 rounded-full whitespace-nowrap tabular-nums";

function ScorePointsBadge({ commit }: { commit: SuspiciousCommit }) {
  const pts = commit.score_points ?? commit.score_breakdown?.total_points ?? 0;
  if (!pts || pts <= 0) return null;

  const bd = commit.score_breakdown;
  const base = bd?.base_points ?? pts;
  const corrob = bd?.corroboration_points ?? 0;
  const capped = Boolean(bd?.capped);
  const contributions = bd?.contributions ?? {};
  const corroboration = bd?.corroboration ?? {};

  const lines: string[] = [];
  lines.push(`Total: +${pts.toFixed(1)} pts${capped ? " (capped)" : ""}`);
  lines.push(`Base: ${base.toFixed(1)} pts`);
  if (corrob > 0) {
    lines.push(`Corroboration: +${corrob.toFixed(1)} pts`);
  }

  const contribEntries = Object.entries(contributions);
  if (contribEntries.length > 0) {
    lines.push("");
    lines.push("Contributions:");
    for (const [k, v] of contribEntries) {
      lines.push(`  ${k.replace(/_/g, " ")}: +${v.toFixed(1)}`);
    }
  }

  const corrobEntries = Object.entries(corroboration);
  if (corrobEntries.length > 0) {
    lines.push("");
    lines.push("Corroboration bonuses:");
    for (const [k, v] of corrobEntries) {
      lines.push(`  ${k.replace(/_/g, " ")}: +${v.toFixed(1)}`);
    }
  }

  const tooltip = lines.join("\n");

  return (
    <span className="inline-flex items-center gap-2 align-middle">
      <span className={SCORE_PILL_CLASS} title={tooltip}>
        +{pts.toFixed(1)} pts
      </span>
      {corrob > 0 ? (
        <span
          className={CORROB_PILL_CLASS}
          title={`Corroboration bonus applied: +${corrob.toFixed(1)} pts\n${corrobEntries
            .map(([k, v]) => `  ${k.replace(/_/g, " ")}: +${v.toFixed(1)}`)
            .join("\n")}`}
        >
          +{corrob.toFixed(1)} corroboration
        </span>
      ) : null}
    </span>
  );
}

function EmailFlags({ commit }: { commit: SuspiciousCommit }) {
  const flags: { label: string; cls: string }[] = [];

  if (commit.is_date_manipulated) {
    flags.push({ label: "DATE MANIPULATED", cls: "border-[#da3633] text-[#ff7b72]" });
  }
  if (commit.is_bulk_backdated) {
    flags.push({ label: "BULK BACKDATE", cls: "border-[#da3633] text-[#ff7b72]" });
  }
  if (commit.is_chronology_jump) {
    flags.push({ label: "CHRONOLOGY JUMP", cls: "border-[#da3633] text-[#ff7b72]" });
  }
  if (commit.is_predates_repo) {
    flags.push({ label: "PREDATES REPO", cls: "border-[#da3633] text-[#ff7b72]" });
  }
  if (commit.is_backdated && !commit.is_date_manipulated) {
    flags.push({ label: "BACKDATED", cls: "border-[#d29922] text-[#d29922]" });
  }

  if (commit.is_bot_commit) flags.push({ label: "BOT", cls: "border-[#8b949e] text-[#8b949e]" });
  if (commit.is_bot_email) flags.push({ label: "BOT EMAIL", cls: "border-[#8b949e] text-[#8b949e]" });
  if (commit.is_author_committer_mismatch) {
    flags.push({ label: "AUTHOR/COMMITTER EMAIL DIFF", cls: "border-[#d29922] text-[#d29922]" });
  }
  if (commit.is_external_email) {
    flags.push({ label: "EXTERNAL CONTRIBUTOR EMAIL", cls: "border-[#58a6ff] text-[#58a6ff]" });
  }
  if (
    commit.is_email_mismatch &&
    !commit.is_author_committer_mismatch &&
    !commit.is_external_email
  ) {
    flags.push({ label: "EMAIL MISMATCH", cls: "border-[#d29922] text-[#d29922]" });
  }
  if (commit.is_burst) flags.push({ label: "BOT BURST", cls: "border-[#d29922] text-[#d29922]" });
  if (commit.is_empty) flags.push({ label: "EMPTY / TRIVIAL", cls: "border-[#d29922] text-[#d29922]" });
  if (commit.is_duplicate) flags.push({ label: "DUPLICATE CODE", cls: "border-[#da3633] text-[#da3633]" });

  const hasScore = (commit.score_points ?? commit.score_breakdown?.total_points ?? 0) > 0;

  if (flags.length === 0 && !hasScore) return null;

  return (
    <div className="flex flex-wrap gap-2 items-center">
      <ScorePointsBadge commit={commit} />
      {flags.map((f) => (
        <span key={f.label} className={`${FLAG_PILL_CLASS} ${f.cls}`}>
          {f.label}
        </span>
      ))}
    </div>
  );
}

export function CommitTable({ commits }: { commits: SuspiciousCommit[] }) {
  return (
    <>
      {/* Mobile stacked cards */}
      <div className="md:hidden divide-y divide-[#30363d]">
        {commits.map((commit) => {
          const gap = Math.abs(commit.time_gap_hours);
          const gapColor =
            commit.is_backdated || gap > 100
              ? "text-[#da3633] font-bold"
              : gap > 50
              ? "text-[#d29922]"
              : "text-[#8b949e]";

          return (
            <div key={commit.commit_hash} className="p-3 space-y-2 min-w-0">
              <div className="flex items-start justify-between gap-2">
                <span className="font-mono text-xs text-[#58a6ff] break-all">
                  {commit.short_hash}
                </span>
                <span className={`text-xs whitespace-nowrap shrink-0 ${gapColor}`}>
                  Gap: {gap.toFixed(1)}h
                  {gap >= 24 && (
                    <span className="ml-1 opacity-70">({(gap / 24).toFixed(1)}d)</span>
                  )}
                </span>
              </div>

              <EmailFlags commit={commit} />

              <p
                className="text-sm text-[#c9d1d9] break-words leading-snug"
                title={commit.message}
              >
                {commit.message || "(no message)"}
              </p>

              <div className="text-xs text-[#8b949e] space-y-1.5 pt-1 min-w-0">
                <div className="min-w-0 leading-snug">
                  <span className="text-[#8b949e]">Author:</span>{" "}
                  <span className="text-[#c9d1d9] break-words">
                    {commit.author || "unknown"}
                  </span>
                  {commit.author_email ? (
                    <div className="font-mono text-[11px] text-[#8b949e] break-all leading-snug mt-0.5">
                      {commit.author_email}
                    </div>
                  ) : null}
                </div>

                {(commit.committer || commit.committer_email) ? (
                  <div className="min-w-0 leading-snug">
                    <span className="text-[#8b949e]">Committer:</span>{" "}
                    <span className="text-[#c9d1d9] break-words">
                      {commit.committer || "unknown"}
                    </span>
                    {commit.committer_email ? (
                      <div className="font-mono text-[11px] text-[#8b949e] break-all leading-snug mt-0.5">
                        {commit.committer_email}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                <div className="pt-0.5 text-[11px] space-y-0.5">
                  <p>
                    <span className="text-[#8b949e]">Author date:</span>{" "}
                    {format(new Date(commit.author_date), "MMM d, yyyy HH:mm")}
                  </p>
                  <p>
                    <span className="text-[#8b949e]">Committer date:</span>{" "}
                    {format(new Date(commit.committer_date), "MMM d, yyyy HH:mm")}
                  </p>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop / tablet table */}
      <div className="hidden md:block w-full overflow-x-auto">
        <Table className="table-fixed min-w-[1040px] w-full">
          <TableHeader className="border-b border-[#30363d] bg-[#161b22]">
            <TableRow className="hover:bg-transparent border-none">
              <TableHead className="w-[96px] text-[#8b949e] text-xs font-semibold">
                Commit
              </TableHead>
              <TableHead className="w-[200px] text-[#8b949e] text-xs font-semibold">
                Author / Email
              </TableHead>
              <TableHead className="w-[200px] text-[#8b949e] text-xs font-semibold">
                Committer / Email
              </TableHead>
              <TableHead className="w-[140px] text-[#8b949e] text-xs font-semibold">
                Dates
              </TableHead>
              <TableHead className="w-[80px] text-[#8b949e] text-xs font-semibold">
                Gap
              </TableHead>
              <TableHead className="w-[324px] text-[#8b949e] text-xs font-semibold">
                Message &amp; Flags
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {commits.map((commit) => {
              const gap = Math.abs(commit.time_gap_hours);
              const gapColor =
                commit.is_backdated || gap > 100
                  ? "text-[#da3633] font-bold"
                  : gap > 50
                  ? "text-[#d29922]"
                  : "text-[#8b949e]";

              return (
                <TableRow
                  key={commit.commit_hash}
                  className="border-b border-[#30363d] hover:bg-[#21262d]"
                >
                  <TableCell className="align-top overflow-hidden">
                    <span className="font-mono text-xs text-[#58a6ff] hover:underline cursor-pointer">
                      {commit.short_hash}
                    </span>
                  </TableCell>

                  <TableCell className="align-top overflow-hidden min-w-0">
                    <div className="min-w-0">
                      <div
                        className="truncate text-xs font-medium text-[#c9d1d9]"
                        title={commit.author}
                      >
                        {commit.author}
                      </div>
                      <div
                        className="truncate text-[11px] text-[#8b949e]"
                        title={commit.author_email}
                      >
                        {commit.author_email || "—"}
                      </div>
                    </div>
                  </TableCell>

                  <TableCell className="align-top overflow-hidden min-w-0">
                    <div className="min-w-0">
                      <div
                        className="truncate text-xs font-medium text-[#c9d1d9]"
                        title={commit.committer || "—"}
                      >
                        {commit.committer || "—"}
                      </div>
                      <div
                        className="truncate text-[11px] text-[#8b949e]"
                        title={commit.committer_email || "—"}
                      >
                        {commit.committer_email || "—"}
                      </div>
                    </div>
                  </TableCell>

                  <TableCell className="align-top overflow-hidden">
                    <div className="whitespace-nowrap text-[11px] text-[#8b949e]">
                      A: {format(new Date(commit.author_date), "MMM d, HH:mm")}
                    </div>
                    <div className="whitespace-nowrap text-[11px] text-[#8b949e]">
                      C: {format(new Date(commit.committer_date), "MMM d, HH:mm")}
                    </div>
                  </TableCell>

                  <TableCell className={`align-top whitespace-nowrap text-xs ${gapColor}`}>
                    {gap.toFixed(1)}h
                  </TableCell>

                  <TableCell className="align-top overflow-hidden min-w-0">
                    <div className="min-w-0 space-y-1.5">
                      <EmailFlags commit={commit} />
                      <div
                        className="truncate text-xs text-[#8b949e]"
                        title={commit.message}
                      >
                        {commit.message || "(no message)"}
                      </div>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </>
  );
}