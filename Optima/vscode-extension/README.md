# Optima for VS Code

AI project spec governance and live drift detection, brought into the editor as a native sidebar panel.

## Features

- **Live Spec Monitor** — when you save a source file, checks it against `tech_stack.prohibited` in `trackpilot.yaml` (a pattern scan through `cli.py --live-check`; no AI). Runs at most once every 3 seconds; failures are logged in the Optima output channel
- **Commit Drift** — AI-powered drift analysis via Groq after every git commit
- **Spec Explorer** — collapsible view of goals, tech stack, architecture, features, decisions
- **Quick Actions** — validate spec, export as Markdown/PDF, sync CLAUDE.md
- **Change Log** — who changed which lines of which file (User, AI Agent (Claude Code), AI Agent (via MCP), AI Agent (likely)): today's counts and latest rows in the sidebar, the full log in **Optima: Open Change Log** (filters, CSV export, open at line). Stored locally under `~/.optima/changelog`, metadata only. See the Optima README, "Change Log (v0.12)"

## Requirements

- Optima installed with `install.bat` / `install.sh` (the extension finds it through `~/.optima/install_location.txt`)
- Project registered via **Optima: Register This Workspace** (or `optima: register project <path>`)
- Optional, for AI drift detection: `GROQ_API_KEY` in the `.env` file in your Optima folder

## Configuration

| Setting | Default | Description |
|---|---|---|
| `optima.pythonPath` | Optima venv python | Path to Python executable |
| `optima.serverPath` | Optima server.py | Path to server.py |
| `optima.liveCheckEnabled` | `true` | Enable live violation checking on save |
| `optima.liveCheckDebounceMs` | `3000` | Wait after the last save before checking, in ms (minimum 3000) |
| `optima.changeLog.enabled` | `true` | Record changes in registered projects (pause one project from the sidebar) |
| `optima.changeLog.burstSeconds` | `30` | Changes by one editor in one file merge into one row until this long without a change |
| `optima.changeLog.retentionDays` | `90` | Days of history to keep |
| `optima.changeLog.snapshotCapMb` | `200` | Total size of local file snapshots |
| `optima.changeLog.likelyMinLines` | `3` | Lines one edit must insert or replace to be "AI Agent (likely)" |
| `optima.changeLog.idleMs` | `2000` | No keyboard/mouse activity for this long = idle |
| `optima.changeLog.debounceMs` | `1500` | Wait after the last keystroke before writing |
| `optima.changeLog.diskSettleMs` | `3000` | Wait after a change on disk before attributing it |

Debugging attribution: add `"optima.changeLog.debug": true` to your settings to see why each change was attributed (Optima output channel).
