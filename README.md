
# Commit Auditor

A full-stack web application that audits GitHub repositories and user profiles for commit anomalies—such as Author Date vs. Committer Date discrepancies, backdated commits, burst activity, and email mismatches.

## Features

- **Repository & Profile Audits:** Paste a GitHub repository or profile URL to inspect commit history and anomaly signals.
- **Configurable Detection Rules:** Adjust sensitivity/mode options and review heuristic weights under **Detection Rules**.
- **Audit History:** Persist and inspect past audits, including mode/sensitivity metadata and quick cleanup.
- **Interactive UI:** Responsive React + TypeScript + Tailwind CSS interface with Recharts visualizations.

## Tech Stack

- **Frontend:** React, TypeScript, Vite, Tailwind CSS, Recharts
- **Backend:** Python, FastAPI, GitPython

## Project Structure

```text
commit-auditor-fullstack/
├── backend/             # FastAPI service & audit heuristics
├── frontend/            # React + TypeScript + Vite UI
└── .gitignore
```

## Detection Rules & Scoring

How Commit Auditor separates real commit history from bot activity, backdating, and duplicated patches—and how the final score is composed.

### Author Date vs. Committer Date (Timestamp Discrepancy)

Every Git commit stores two timestamps:

- **Author Date** — when the commit was originally written (can be set arbitrarily, e.g. `git commit --date="2020-01-01"`).
- **Committer Date** — when the commit was actually applied to the repository (usually when the command ran).

Commit Auditor calculates `|Committer Date - Author Date|` for every commit to separate routine workflow offsets from deliberate manipulation:

- **Isolated backdates (low weight):** A gap above the threshold on its own is flagged as `BACKDATED` (often legitimate from rebases, cherry-picks, or patch applications).
- **Date manipulation suspected (high weight):** Applies `DATE MANIPULATED` when strong patterns trigger—roughly **5×** the base weight of an isolated backdate in the **Balanced** profile, plus corroboration bonuses when paired with other strong signals:
  - **PREDATES REPO** — commit timestamp is earlier than the repository's creation date.
  - **CHRONOLOGY JUMP** — walking history newest-first, a commit's author date is older than its parent's.
  - **BULK BACKDATE** — multiple backdated commits share a burst of committer times while author dates span days or months.
  - **Author after committer** — author date is meaningfully later than the committer date.
  - **Fresh repo, old commits** — repo is under 30 days old, but commits claim to be older than 90 days *and* are backdated.

### Threshold (Hours)

Minimum timestamp gap before a commit is flagged (`abs(Committer Date - Author Date) > threshold`):

- **Strict (0.5h – 1h):** Catches minor backdating or clock skew; higher chance of noise from rebases/merges.
- **Balanced (6h):** Ignores same-day workflow shifts while catching multi-day or multi-month backdating.
- **Lenient (24h+):** Focuses on clearly forged history while filtering out routine rebases and patches.

### Scoring Weights, Profiles & Corroboration

Formula: `min(100, 100 * sum_points / total_commits)`, clamped to **0–100**. Flagged commits show a `+X.X pts` badge with per-rule and corroboration tooltips.

| Signal | Strict | Balanced | Lenient |
| --- | --- | --- | --- |
| Burst commits (strong) | 35 | 25 | 16 |
| Duplicate patch (strong) | 30 | 22 | 14 |
| Date manipulation (moderate + corroboration) | 22 | 15 | 10 |
| Empty / trivial (medium) | 16 | 12 | 8 |
| Email mismatch (medium, dampened in collab) | 14 | 10 | 6 |
| External contributor email (low) | 5 | 3 | 2 |
| Isolated backdate (low) | 6 | 3 | 2 |
| Bot email (very low; never standalone) | 1 | 0.5 | 0.2 |

#### Corroboration Bonuses (Balanced baseline)

When multiple strong signals co-occur on the same commit, a `+X corroboration` bonus is added:

- Date manipulation + burst commits: **+12 pts**
- Date manipulation + predates repo: **+12 pts**
- Date manipulation + bulk backdate: **+10 pts**
- Date manipulation + duplicate patch: **+10 pts**
- Date manipulation + chronology jump: **+8 pts**
- Date manipulation + email mismatch: **+6 pts**
- Date manipulation + empty/trivial: **+6 pts**
- Burst commits + duplicate patch: **+8 pts**
- Burst commits + empty/trivial: **+6 pts**

Profiles scale corroboration and per-commit caps: **Strict** (70 pts cap), **Balanced** (60 pts cap), **Lenient** (50 pts cap).

#### Dampening & Allowlists

- **Collaborative repos** (2+ distinct authors): Reduces email-mismatch weight by **75–85%**.
- **Noreply allowlist:** `noreply@github.com`, owner `@users.noreply.github.com`, and known bots (`dependabot`, `renovate`, `github-actions`, `greenkeeper`) count as valid owner identity.
- **Bot-only commits:** Excluded from standalone risk unless paired with a burst, backdate, duplicate, or empty change.

#### Severity Tiers by Profile

| Profile | Legitimate | Suspicious | Fraudulent |
| --- | --- | --- | --- |
| Strict | < 5% | 5% – 17.99% | >= 18% |
| Balanced | < 8% | 8% – 24.99% | >= 25% |
| Lenient | < 12% | 12% – 34.99% | >= 35% |

### Email Differences (Context-Aware)

- **Author vs. committer email:** Rebases, cherry-picks, or maintainer-applied patches.
- **External contributor email:** Open-source PR merges (low weight).
- **Bot / automated email:** `[bot]` accounts (badged separately; excluded from standalone risk).

### Burst Commits, Duplicate Patches & Empty/Trivial Commits

- **Burst commits:** Analyzed by **committer date**; **15+ commits within 10 minutes** trigger a burst flag.
- **Duplicate patches:** In Deep Audit mode, strips Git headers, lockfiles, and binary assets, then flags repeated **3+ line** code patches (excluding revert/reapply pairs and merges).
- **Empty / trivial commits:** Flags `--allow-empty`, whitespace-only, and comment-only commits.

### Common False Positives

Rebasing, squash merges, cherry-picking/patch application, multi-contributor PRs, GitHub noreply/private emails, automated bots, and clock/timezone drift can all produce non-zero deltas. Raise the threshold (e.g. `24h`), switch to **Lenient**, or toggle off bot commits in results when reviewing human activity.
