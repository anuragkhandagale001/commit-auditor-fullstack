cat << 'EOF' > README.md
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
