import {
  Clock,
  Mail,
  Copy,
  Zap,
  AlertTriangle,
  GitCommit,
  SlidersHorizontal,
  Info,
  Shield,
  Plus,
} from "lucide-react";

export function DetectionRules() {
  return (
    <div className="space-y-5 sm:space-y-6 mb-12 pb-16">
      <div className="border-b border-[#30363d] pb-2">
        <h2 className="text-base sm:text-lg font-semibold text-white">Detection Rules</h2>
        <p className="text-xs sm:text-sm text-[#8b949e]">
          How Commit Auditor separates real commit history from bot activity, backdating,
          and duplicated patches — and how the final score is composed.
        </p>
      </div>

      {/* Core rule */}
      <div className="border border-[#30363d] bg-[#161b22] rounded-md p-4 sm:p-6">
        <div className="flex items-start sm:items-center gap-3 mb-3">
          <div className="p-2 bg-[#0d1117] rounded-md border border-[#30363d] shrink-0">
            <Clock className="h-4 w-4 sm:h-5 sm:w-5 text-[#d29922]" />
          </div>
          <h3 className="text-sm sm:text-base font-semibold text-white">
            Author Date vs. Committer Date (Timestamp Discrepancy)
          </h3>
        </div>
        <div className="space-y-3 text-xs sm:text-sm text-[#8b949e] leading-relaxed text-justify hyphens-auto">
          <p>Every Git commit stores two timestamps:</p>
          <ul className="list-disc list-inside space-y-1.5 pl-1">
            <li>
              <strong className="text-[#c9d1d9]">Author Date</strong> — when the commit was
              originally written. It can be set arbitrarily by the person committing (e.g.,{" "}
              <code className="text-[#58a6ff] bg-[#0d1117] px-1.5 py-px rounded text-[11px] sm:text-xs break-all hyphens-none">
                git commit --date="2020-01-01"
              </code>
              ).
            </li>
            <li>
              <strong className="text-[#c9d1d9]">Committer Date</strong> — when the commit was
              actually applied to the repository (usually the real time the command ran).
            </li>
          </ul>
          <p>
            Commit Auditor calculates the absolute gap{" "}
            <code className="text-[#58a6ff] bg-[#0d1117] px-1.5 py-px rounded text-[11px] sm:text-xs break-all hyphens-none">
              |Committer Date − Author Date|
            </code>{" "}
            for every commit and distinguishes <strong className="text-[#c9d1d9]">routine
            workflow offsets</strong> from <strong className="text-[#c9d1d9]">deliberate date
            manipulation</strong>.
          </p>
          <div className="space-y-2">
            <p className="text-[#c9d1d9] font-semibold">Isolated backdates (low weight)</p>
            <p>
              A gap larger than the threshold is flagged as{" "}
              <span className="text-[#d29922] font-semibold">BACKDATED</span> when it appears
              alone. These are often legitimate — rebases, cherry-picks, or a maintainer
              applying a patch preserve the author date but set a new committer date.
            </p>
          </div>
          <div className="space-y-2">
            <p className="text-[#ff7b72] font-semibold">Date manipulation suspected (high weight)</p>
            <p>
              The <span className="text-[#ff7b72] font-semibold">DATE MANIPULATED</span> badge is
              applied when a commit shows a strong manipulation signal. Badges are combined so
              reviewers see exactly which pattern triggered:
            </p>
            <ul className="list-disc list-inside space-y-1.5 pl-1">
              <li>
                <strong className="text-[#c9d1d9]">PREDATES REPO</strong> — commit timestamp is
                earlier than the repository’s creation date (impossible unless faked).
              </li>
              <li>
                <strong className="text-[#c9d1d9]">CHRONOLOGY JUMP</strong> — walking history
                newest-first, a commit’s author date is older than its parent’s; dates are out
                of order in history.
              </li>
              <li>
                <strong className="text-[#c9d1d9]">BULK BACKDATE</strong> — several backdated
                commits share a burst of committer times, with author dates spread across days
                or months (classic backdating script).
              </li>
              <li>
                <strong className="text-[#c9d1d9]">Author after committer</strong> — author date
                is meaningfully later than the committer date (future-dated author timestamp).
              </li>
              <li>
                <strong className="text-[#c9d1d9]">Fresh repo, old commits</strong> — repo is
                under 30 days old but commits claim to be older than 90 days <em>and</em> are
                backdated.
              </li>
            </ul>
            <p>
              Manipulation signals carry roughly{" "}
              <strong className="text-[#c9d1d9]">5× the base weight</strong> of an isolated
              backdate in the Balanced profile, and trigger <em>corroboration bonuses</em> when
              paired with other strong signals (see Scoring Weights &amp; Corroboration below).
            </p>
          </div>
        </div>
      </div>

      {/* Threshold */}
      <div className="border border-[#30363d] bg-[#161b22] rounded-md p-4 sm:p-6">
        <div className="flex items-start sm:items-center gap-3 mb-3">
          <div className="p-2 bg-[#0d1117] rounded-md border border-[#30363d] shrink-0">
            <SlidersHorizontal className="h-4 w-4 sm:h-5 sm:w-5 text-[#58a6ff]" />
          </div>
          <h3 className="text-sm sm:text-base font-semibold text-white">
            How the Hour Threshold Applies
          </h3>
        </div>
        <div className="space-y-3 text-xs sm:text-sm text-[#8b949e] leading-relaxed text-justify hyphens-auto">
          <p>
            The <strong className="text-[#c9d1d9]">Threshold (Hours)</strong> is the minimum
            timestamp gap before a commit is flagged:
          </p>
          <ul className="list-disc list-inside space-y-1.5 pl-1">
            <li>
              <strong className="text-[#c9d1d9]">Strict (0.5h – 1h)</strong> — catches even
              small backdating or timezone/clock skew, but may surface more noise from
              rebases or branch merges.
            </li>
            <li>
              <strong className="text-[#c9d1d9]">Balanced (6h)</strong> — ignores same-day
              workflow shifts while still catching commits backdated by days or months.
            </li>
            <li>
              <strong className="text-[#c9d1d9]">Lenient (24h+)</strong> — focuses only on
              clearly forged history while ignoring legitimate rebases and patch applications.
            </li>
          </ul>
          <p>
            A commit is flagged when{" "}
            <code className="text-[#58a6ff] bg-[#0d1117] px-1.5 py-px rounded text-[11px] sm:text-xs break-all hyphens-none">
              abs(Committer Date − Author Date) &gt; threshold
            </code>
            . The chosen <strong className="text-[#c9d1d9]">Scoring Profile</strong> (Strict /
            Balanced / Lenient) adjusts both the tier thresholds and per-signal weights
            independently of the hour threshold.
          </p>
        </div>
      </div>

      {/* Scoring weights & corroboration */}
      <div className="border border-[#30363d] bg-[#161b22] rounded-md p-4 sm:p-6">
        <div className="flex items-start sm:items-center gap-3 mb-3">
          <div className="p-2 bg-[#0d1117] rounded-md border border-[#30363d] shrink-0">
            <Shield className="h-4 w-4 sm:h-5 sm:w-5 text-[#f78166]" />
          </div>
          <h3 className="text-sm sm:text-base font-semibold text-white">
            Scoring Weights, Profiles &amp; Corroboration
          </h3>
        </div>
        <div className="space-y-4 text-xs sm:text-sm text-[#8b949e] leading-relaxed text-justify hyphens-auto">
          <p>
            Signals are weighted by how hard they are to forge. The final score is{" "}
            <code className="text-[#58a6ff] bg-[#0d1117] px-1.5 py-px rounded text-[11px] sm:text-xs hyphens-none">
              min(100, 100 × Σpoints ÷ total_commits)
            </code>{" "}
            and clamped to <strong className="text-[#c9d1d9]">0–100</strong>. Every flagged
            commit shows a{" "}
            <span className="text-[#f78166] font-semibold">+X.X pts</span> badge whose
            tooltip lists the exact per-rule contributions and any corroboration bonus.
          </p>

          <div className="overflow-x-auto">
            <table className="w-full text-[11px] sm:text-xs border border-[#30363d] rounded overflow-hidden">
              <thead className="bg-[#0d1117]">
                <tr>
                  <th className="text-left px-2.5 py-1.5 text-[#c9d1d9] font-semibold">Signal</th>
                  <th className="text-right px-2.5 py-1.5 text-[#c9d1d9] font-semibold">Strict</th>
                  <th className="text-right px-2.5 py-1.5 text-[#c9d1d9] font-semibold">Balanced</th>
                  <th className="text-right px-2.5 py-1.5 text-[#c9d1d9] font-semibold">Lenient</th>
                </tr>
              </thead>
              <tbody className="text-[#8b949e]">
                <tr className="border-t border-[#30363d]">
                  <td className="px-2.5 py-1.5">
                    Burst commits <span className="text-[#8b949e]/70">(strong)</span>
                  </td>
                  <td className="text-right px-2.5 py-1.5 font-mono">35</td>
                  <td className="text-right px-2.5 py-1.5 font-mono">25</td>
                  <td className="text-right px-2.5 py-1.5 font-mono">16</td>
                </tr>
                <tr className="border-t border-[#30363d]">
                  <td className="px-2.5 py-1.5">
                    Duplicate patch <span className="text-[#8b949e]/70">(strong)</span>
                  </td>
                  <td className="text-right px-2.5 py-1.5 font-mono">30</td>
                  <td className="text-right px-2.5 py-1.5 font-mono">22</td>
                  <td className="text-right px-2.5 py-1.5 font-mono">14</td>
                </tr>
                <tr className="border-t border-[#30363d]">
                  <td className="px-2.5 py-1.5">
                    Date manipulation <span className="text-[#8b949e]/70">(moderate + corroboration)</span>
                  </td>
                  <td className="text-right px-2.5 py-1.5 font-mono">22</td>
                  <td className="text-right px-2.5 py-1.5 font-mono">15</td>
                  <td className="text-right px-2.5 py-1.5 font-mono">10</td>
                </tr>
                <tr className="border-t border-[#30363d]">
                  <td className="px-2.5 py-1.5">
                    Empty / trivial <span className="text-[#8b949e]/70">(medium)</span>
                  </td>
                  <td className="text-right px-2.5 py-1.5 font-mono">16</td>
                  <td className="text-right px-2.5 py-1.5 font-mono">12</td>
                  <td className="text-right px-2.5 py-1.5 font-mono">8</td>
                </tr>
                <tr className="border-t border-[#30363d]">
                  <td className="px-2.5 py-1.5">
                    Email mismatch <span className="text-[#8b949e]/70">(medium, dampened in collab)</span>
                  </td>
                  <td className="text-right px-2.5 py-1.5 font-mono">14</td>
                  <td className="text-right px-2.5 py-1.5 font-mono">10</td>
                  <td className="text-right px-2.5 py-1.5 font-mono">6</td>
                </tr>
                <tr className="border-t border-[#30363d]">
                  <td className="px-2.5 py-1.5">
                    External contributor email <span className="text-[#8b949e]/70">(low)</span>
                  </td>
                  <td className="text-right px-2.5 py-1.5 font-mono">5</td>
                  <td className="text-right px-2.5 py-1.5 font-mono">3</td>
                  <td className="text-right px-2.5 py-1.5 font-mono">2</td>
                </tr>
                <tr className="border-t border-[#30363d]">
                  <td className="px-2.5 py-1.5">
                    Isolated backdate <span className="text-[#8b949e]/70">(low)</span>
                  </td>
                  <td className="text-right px-2.5 py-1.5 font-mono">6</td>
                  <td className="text-right px-2.5 py-1.5 font-mono">3</td>
                  <td className="text-right px-2.5 py-1.5 font-mono">2</td>
                </tr>
                <tr className="border-t border-[#30363d]">
                  <td className="px-2.5 py-1.5">
                    Bot email <span className="text-[#8b949e]/70">(very low; never standalone)</span>
                  </td>
                  <td className="text-right px-2.5 py-1.5 font-mono">1</td>
                  <td className="text-right px-2.5 py-1.5 font-mono">0.5</td>
                  <td className="text-right px-2.5 py-1.5 font-mono">0.2</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="space-y-1.5">
            <p className="text-[#f78166] font-semibold flex items-center gap-1.5">
              <Plus className="h-3.5 w-3.5" />
              Corroboration bonuses (Balanced values)
            </p>
            <p>
              When multiple strong signals co-occur on the <em>same commit</em>, the per-commit
              score gets an extra corroboration bonus. The UI shows a{" "}
              <span className="text-[#3fb950] font-semibold">+X corroboration</span> pill on the
              commit with a tooltip listing each rule that fired.
            </p>
            <ul className="list-disc list-inside space-y-1 text-[11px] sm:text-xs pl-1">
              <li>
                Date manipulation + burst commits:{" "}
                <strong className="text-[#c9d1d9]">+12 pts</strong>
              </li>
              <li>
                Date manipulation + predates repo:{" "}
                <strong className="text-[#c9d1d9]">+12 pts</strong>
              </li>
              <li>
                Date manipulation + bulk backdate:{" "}
                <strong className="text-[#c9d1d9]">+10 pts</strong>
              </li>
              <li>
                Date manipulation + duplicate patch:{" "}
                <strong className="text-[#c9d1d9]">+10 pts</strong>
              </li>
              <li>
                Date manipulation + chronology jump:{" "}
                <strong className="text-[#c9d1d9]">+8 pts</strong>
              </li>
              <li>
                Date manipulation + email mismatch:{" "}
                <strong className="text-[#c9d1d9]">+6 pts</strong>
              </li>
              <li>
                Date manipulation + empty/trivial:{" "}
                <strong className="text-[#c9d1d9]">+6 pts</strong>
              </li>
              <li>
                Burst commits + duplicate patch:{" "}
                <strong className="text-[#c9d1d9]">+8 pts</strong>
              </li>
              <li>
                Burst commits + empty/trivial:{" "}
                <strong className="text-[#c9d1d9]">+6 pts</strong>
              </li>
            </ul>
            <p className="text-[11px] text-[#8b949e]">
              Strict profile scales corroboration bonuses up (e.g. +14 for date manipulation +
              burst); Lenient scales them down (e.g. +6). Per-commit totals are capped at{" "}
              <strong className="text-[#c9d1d9]">70 pts</strong> (Strict),{" "}
              <strong className="text-[#c9d1d9]">60</strong> (Balanced), or{" "}
              <strong className="text-[#c9d1d9]">50</strong> (Lenient).
            </p>
          </div>

          <div className="space-y-1.5">
            <p className="text-[#c9d1d9] font-semibold">Dampening &amp; allowlists</p>
            <ul className="list-disc list-inside space-y-1 text-[11px] sm:text-xs pl-1">
              <li>
                <strong className="text-[#c9d1d9]">Collaborative repos</strong> (≥ 2 distinct
                authors) reduce the email-mismatch weight by 75–85% — standalone email
                differences stay low, but still stack with corroboration bonuses when paired
                with stronger signals.
              </li>
              <li>
                <strong className="text-[#c9d1d9]">Noreply allowlist</strong> —{" "}
                <code className="text-[#58a6ff] bg-[#0d1117] px-1.5 py-px rounded text-[11px] hyphens-none">
                  noreply@github.com
                </code>
                , the owner’s{" "}
                <code className="text-[#58a6ff] bg-[#0d1117] px-1.5 py-px rounded text-[11px] hyphens-none">
                  @users.noreply.github.com
                </code>
                , and known bot addresses (dependabot, renovate, github-actions, greenkeeper)
                are treated as valid identity for the owner.
              </li>
              <li>
                <strong className="text-[#c9d1d9]">Bot-only commits</strong> with no strong
                anomaly are excluded from standalone risk — they only score if paired with a
                burst, backdate, duplicate, or empty change.
              </li>
            </ul>
          </div>

          <div className="space-y-1.5">
            <p className="text-[#c9d1d9] font-semibold">Severity tiers by profile</p>
            <div className="overflow-x-auto">
              <table className="w-full text-[11px] sm:text-xs border border-[#30363d] rounded overflow-hidden">
                <thead className="bg-[#0d1117]">
                  <tr>
                    <th className="text-left px-2.5 py-1.5 text-[#c9d1d9] font-semibold">Profile</th>
                    <th className="text-right px-2.5 py-1.5 text-[#3fb950] font-semibold">Legitimate</th>
                    <th className="text-right px-2.5 py-1.5 text-[#d29922] font-semibold">Suspicious</th>
                    <th className="text-right px-2.5 py-1.5 text-[#ff7b72] font-semibold">Fraudulent</th>
                  </tr>
                </thead>
                <tbody className="text-[#8b949e]">
                  <tr className="border-t border-[#30363d]">
                    <td className="px-2.5 py-1.5 font-semibold text-[#c9d1d9]">Strict</td>
                    <td className="text-right px-2.5 py-1.5 font-mono">&lt; 5%</td>
                    <td className="text-right px-2.5 py-1.5 font-mono">5% – 17.99%</td>
                    <td className="text-right px-2.5 py-1.5 font-mono">≥ 18%</td>
                  </tr>
                  <tr className="border-t border-[#30363d]">
                    <td className="px-2.5 py-1.5 font-semibold text-[#c9d1d9]">Balanced</td>
                    <td className="text-right px-2.5 py-1.5 font-mono">&lt; 8%</td>
                    <td className="text-right px-2.5 py-1.5 font-mono">8% – 24.99%</td>
                    <td className="text-right px-2.5 py-1.5 font-mono">≥ 25%</td>
                  </tr>
                  <tr className="border-t border-[#30363d]">
                    <td className="px-2.5 py-1.5 font-semibold text-[#c9d1d9]">Lenient</td>
                    <td className="text-right px-2.5 py-1.5 font-mono">&lt; 12%</td>
                    <td className="text-right px-2.5 py-1.5 font-mono">12% – 34.99%</td>
                    <td className="text-right px-2.5 py-1.5 font-mono">≥ 35%</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-[#8b949e] pt-1 flex items-start gap-1.5">
              <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span className="flex-1 min-w-0 text-justify hyphens-auto">
                The Scoring Profile is chosen on the New Audit form. Changing profiles does not
                change which commits are flagged — only their point weights, corroboration
                bonuses, tier thresholds, and per-commit caps. The Score Breakdown card on the
                Dashboard shows exactly how the final score was composed.
              </span>
            </p>
          </div>
        </div>
      </div>

      {/* Additional signals */}
      <div className="grid gap-3 sm:gap-4 grid-cols-1 md:grid-cols-2">
        {/* Email differences */}
        <div className="border border-[#30363d] bg-[#161b22] rounded-md p-4 sm:p-5">
          <div className="flex items-center gap-3 mb-2">
            <Mail className="h-4 w-4 sm:h-5 sm:w-5 text-[#da3633] shrink-0" />
            <h3 className="text-sm font-semibold text-white">
              Email Differences (Context-Aware)
            </h3>
          </div>
          <p className="text-xs sm:text-sm text-[#8b949e] leading-relaxed text-justify hyphens-auto">
            Instead of a single generic mismatch, the auditor classifies email differences:
          </p>
          <ul className="list-disc list-inside space-y-1.5 text-xs sm:text-sm text-[#8b949e] mt-1.5 pl-1 text-justify hyphens-auto">
            <li>
              <strong className="text-[#c9d1d9]">Author vs. committer email</strong> — commit
              was rebased, cherry-picked, or applied by a maintainer.
            </li>
            <li>
              <strong className="text-[#c9d1d9]">External contributor email</strong> — PRs
              merged from contributors; very common in open-source repos and low-weight.
            </li>
            <li>
              <strong className="text-[#c9d1d9]">Bot / automated email</strong> —{" "}
              <code className="text-[#58a6ff] bg-[#0d1117] px-1.5 py-px rounded text-[11px] sm:text-xs whitespace-nowrap hyphens-none">
                [bot]
              </code>{" "}
              accounts like Dependabot or GitHub Actions; badged separately and excluded from
              standalone risk.
            </li>
          </ul>
          <p className="text-xs sm:text-sm text-[#8b949e] leading-relaxed mt-2 text-justify hyphens-auto">
            GitHub{" "}
            <code className="text-[#58a6ff] bg-[#0d1117] px-1.5 py-px rounded text-[11px] sm:text-xs whitespace-nowrap hyphens-none">
              noreply
            </code>{" "}
            addresses and private profile emails are treated as valid for the owner.
            Standalone email differences are weighted very low; risk increases primarily when
            paired with large author/committer time deltas, burst commits, or duplicate
            patches.
          </p>
        </div>

        {/* Bursts */}
        <div className="border border-[#30363d] bg-[#161b22] rounded-md p-4 sm:p-5">
          <div className="flex items-center gap-3 mb-2">
            <Zap className="h-4 w-4 sm:h-5 sm:w-5 text-[#d29922] shrink-0" />
            <h3 className="text-sm font-semibold text-white">Burst Commits (Bot Scripts)</h3>
          </div>
          <p className="text-xs sm:text-sm text-[#8b949e] leading-relaxed text-justify hyphens-auto">
            Contribution bots often spread <em>author dates</em> across months but run{" "}
            <code className="text-[#58a6ff] bg-[#0d1117] px-1.5 py-px rounded text-[11px] sm:text-xs whitespace-nowrap hyphens-none">
              git commit
            </code>{" "}
            many times in a few minutes. We analyze{" "}
            <strong className="text-[#c9d1d9]">committer dates</strong>: 15+ commits within 10
            minutes are flagged as a burst.
          </p>
        </div>

        {/* Duplicate patches */}
        <div className="border border-[#30363d] bg-[#161b22] rounded-md p-4 sm:p-5">
          <div className="flex items-center gap-3 mb-2">
            <Copy className="h-4 w-4 sm:h-5 sm:w-5 text-[#58a6ff] shrink-0" />
            <h3 className="text-sm font-semibold text-white">Duplicate Patches</h3>
          </div>
          <p className="text-xs sm:text-sm text-[#8b949e] leading-relaxed text-justify hyphens-auto">
            In Deep Audit mode, meaningful code changes are hashed after stripping Git headers,
            lockfiles, and binary assets. Reapplying the same 3+ line code patch is flagged as
            duplicate (revert/reapply pairs and merge commits are excluded).
          </p>
        </div>

        {/* Empty commits */}
        <div className="border border-[#30363d] bg-[#161b22] rounded-md p-4 sm:p-5">
          <div className="flex items-center gap-3 mb-2">
            <GitCommit className="h-4 w-4 sm:h-5 sm:w-5 text-[#d29922] shrink-0" />
            <h3 className="text-sm font-semibold text-white">Empty / Trivial Commits</h3>
          </div>
          <p className="text-xs sm:text-sm text-[#8b949e] leading-relaxed text-justify hyphens-auto">
            Detects{" "}
            <code className="text-[#58a6ff] bg-[#0d1117] px-1.5 py-px rounded text-[11px] sm:text-xs whitespace-nowrap hyphens-none">
              --allow-empty
            </code>{" "}
            commits, whitespace-only edits, and comment-only changes used to inflate
            contribution counts.
          </p>
        </div>
      </div>

      {/* False positives */}
      <div className="border border-[#30363d] bg-[#161b22] rounded-md p-4 sm:p-6 flex flex-col sm:flex-row items-start gap-3 sm:gap-4">
        <AlertTriangle className="h-5 w-5 sm:h-6 sm:w-6 text-[#8b949e] shrink-0 mt-0.5" />
        <div className="space-y-2">
          <h3 className="text-white font-semibold text-sm sm:text-base">
            Common False Positives
          </h3>
          <p className="text-xs sm:text-sm text-[#8b949e] leading-relaxed text-justify hyphens-auto">
            A non-zero discrepancy is a heuristic signal, not proof of fraud. Legitimate
            workflows routinely change committer dates or produce differing emails:
          </p>
          <ul className="list-disc list-inside space-y-2.5 text-xs sm:text-sm text-[#8b949e] pl-1 text-justify hyphens-auto">
            <li>
              <strong className="text-[#c9d1d9]">Rebasing</strong> —{" "}
              <code className="text-[#58a6ff] bg-[#0d1117] px-1 py-px rounded text-[11px] sm:text-xs whitespace-nowrap hyphens-none">
                git rebase
              </code>{" "}
              rewrites commits and updates their committer timestamp to now.
            </li>
            <li>
              <strong className="text-[#c9d1d9]">Squash merges</strong> — merging many old
              commits creates one commit with a brand-new committer date.
            </li>
            <li>
              <strong className="text-[#c9d1d9]">Cherry-picking / applying patches</strong> —
              maintainers applying someone else's patch preserve the author date but set a new
              committer date.
            </li>
            <li>
              <strong className="text-[#c9d1d9]">
                Open-source PRs &amp; multi-contributor repos
              </strong>{" "}
              — contributor emails naturally differ from the repo owner; standalone mismatches
              are low-weight.
            </li>
            <li>
              <strong className="text-[#c9d1d9]">GitHub noreply / private emails</strong> —
              users with hidden emails commit via{" "}
              <code className="text-[#58a6ff] bg-[#0d1117] px-1 py-px rounded text-[11px] sm:text-xs break-all hyphens-none">
                @users.noreply.github.com
              </code>{" "}
              and are treated as valid for the owner.
            </li>
            <li>
              <strong className="text-[#c9d1d9]">Automated bots</strong> — Dependabot and
              Actions commits show a{" "}
              <code className="text-[#58a6ff] bg-[#0d1117] px-1 py-px rounded text-[11px] sm:text-xs whitespace-nowrap hyphens-none">
                [bot]
              </code>{" "}
              badge and are low-risk unless paired with other anomalies.
            </li>
            <li>
              <strong className="text-[#c9d1d9]">Clock / timezone differences</strong> — a
              developer's machine clock being wrong or commits imported from another VCS can
              shift timestamps by hours.
            </li>
          </ul>
          <p className="text-[11px] sm:text-xs text-[#8b949e] pt-1 flex items-start gap-1.5">
            <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span className="flex-1 min-w-0 text-justify hyphens-auto">
              Use a higher threshold (e.g. 24h) to filter out routine rebases and patch
              applications, and toggle bot commits off in the results if you only want human
              activity. If a real open-source project is still showing Suspicious or Fraudulent
              verdicts, try the Lenient profile — it raises tier thresholds and dampens
              borderline signals.
            </span>
          </p>
        </div>
      </div>
    </div>
  );
}