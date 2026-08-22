# Optima for VS Code

AI project spec governance and live drift detection, brought into the editor as a native sidebar panel.

## Features

- **Live Spec Monitor** — checks files against `tech_stack.prohibited` on every save
- **Commit Drift** — AI-powered drift analysis via Groq after every git commit
- **Spec Explorer** — collapsible view of goals, tech stack, architecture, features, decisions
- **Quick Actions** — validate spec, export as Markdown/PDF, sync CLAUDE.md

## Requirements

- Optima MCP server at `C:\Users\malva\Optima\`
- Project registered via `optima: register project <path>`
- `GROQ_API_KEY` in `C:\Users\malva\Optima\.env`

## Configuration

| Setting | Default | Description |
|---|---|---|
| `optima.pythonPath` | Optima venv python | Path to Python executable |
| `optima.serverPath` | Optima server.py | Path to server.py |
| `optima.liveCheckEnabled` | `true` | Enable live violation checking on save |
| `optima.liveCheckDebounceMs` | `500` | Debounce delay in ms |
