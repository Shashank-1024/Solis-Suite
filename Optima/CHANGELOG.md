# Optima Changelog

## v0.10.0 (2026-06-30)

### Portability — Optima now works on any machine

- **No more hardcoded paths.** All `C:\Users\malva\...` references removed from Python, shell scripts, and VS Code extension config.
- **Data moved from `~/.claude/` to `~/.optima/`** — registry, drift log, and backups now live in a dedicated directory. Automatic migration on first run copies existing data transparently.
- **Onboarding flow** — new 4-step wizard shown on first launch: welcome, optional Groq key setup (with live test), first project registration, and done. Skippable at each step.
- **New API endpoints**: `GET /api/onboarding-status`, `POST /api/onboarding/test-groq-key`, `POST /api/onboarding/save-groq-key`, `POST /api/onboarding/complete`.
- **Cross-platform shell scripts**: `install.sh` and `dashboard/start_dashboard.sh` for Mac/Linux (alongside existing `.bat` files for Windows).
- **Git hook uses `sys.executable`** instead of bare `python`, so it works regardless of how Python is installed or activated.
- **VS Code extension**: default `pythonPath` and `serverPath` settings are now empty strings — users fill in their own paths after install.
- **Groq key missing message** now directs users to the dashboard Settings page instead of a hardcoded file path.
- Dashboard version bumped to 0.10.0 everywhere (FastAPI app, startup print, setup HTML, Sidebar footer, `package.json`).
- MCP server version bumped to 0.10.0.

## v0.9.0 (2026-06-29)

### New: Spec Intelligence

Five new MCP tools and a new dashboard page for analysing how well the codebase matches the spec.

- **`spec_coverage_report <project>`** — scores spec vs codebase (0–100) across five categories
- **`detect_spec_conflicts <project>`** — finds contradictions inside the spec (required vs prohibited, in-scope vs out-of-scope)
- **`suggest_constraints <project>`** — scans code patterns and suggests missing spec rules
- **`spec_history <project>`** — shows git commits that touched spec files
- **`recommend_spec_improvements <project>`** — full analysis + optional Groq AI synthesis
- `get_session_context` now appends a spec intelligence snapshot (coverage score, alerts)
- New **Intelligence** page in the web dashboard with health score circle, coverage bars, conflict list, and "Run Analysis" button
- `spec_intelligence.py` — standalone analysis module (no new dependencies)

## v0.8.0 (2026-06-29)

### New: Local Web Dashboard

A full local web dashboard at `http://localhost:7842` built with FastAPI (backend) and React + Vite + Tailwind CSS (frontend).

**New MCP tool:**

| Tool | Description |
|------|-------------|
| `open_dashboard()` | Launches the FastAPI backend and opens http://localhost:7842 in the browser. |

**Dashboard pages:**

| Page | Route | Description |
|------|-------|-------------|
| Dashboard | `/` | Summary stats (projects, drift, decisions, coverage) + project cards |
| Project Detail | `/projects/:name` | Spec viewer, drift timeline, decisions table, agent sync status — with Edit panels |
| Drift History | `/drift` | Filterable drift event timeline with resolve button |
| Decisions Log | `/decisions` | Sortable table of all architectural decisions across projects |
| Analytics | `/analytics` | Charts: spec coverage, drift by week, decisions by project, most violated constraints |

**API endpoints (dashboard/dashboard.py):**

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/projects` | List all registered projects with summary |
| GET | `/api/projects/{name}` | Full project detail including raw spec, drift events, agent sync |
| GET | `/api/drift` | All drift events, filterable by project/severity/resolved |
| GET | `/api/decisions` | All architectural decisions, filterable by project |
| GET | `/api/analytics` | Aggregate analytics data for charts |
| POST | `/api/projects/{name}/spec` | Update a spec section (append or replace) |
| POST | `/api/projects/{name}/sync-agents` | Sync all four agent config files |
| POST | `/api/drift/{event_id}/resolve` | Mark a drift event as resolved |

**Design system:**
- Colors: `#5B8DEF` (blue), `#8B5CF6` (purple), `#34C48C` (success), `#F0A842` (warning), `#E85D75` (error)
- Font: Plus Jakarta Sans
- Light and dark modes via CSS custom properties

**Files added:**
- `dashboard/dashboard.py` — FastAPI backend
- `dashboard/requirements.txt`
- `dashboard/start_dashboard.bat`
- `dashboard/frontend/` — React + Vite + Tailwind SPA

**Manual start:**
```bat
cd C:\Users\malva\Optima
venv\Scripts\python.exe dashboard\dashboard.py
```

## v0.7.0 (2026-06-29)

### New tools (4 added)

| Tool | Description |
|------|-------------|
| `sync_all_agents(project)` | Generate all four agent config files from the spec: `.cursorrules`, `AGENTS.md`, `CLAUDE.md`, `.antigravity`. Backs up existing CLAUDE.md and records `last_agent_sync` in the registry. |
| `sync_agent(project, agent)` | Regenerate a single agent config. `agent` accepts `cursor`, `codex`, `claude`, or `antigravity`. |
| `agent_status(project)` | Show which agent config files exist, when they were last modified, and whether each is in sync with the current spec. |
| `install_sync_hook(project)` | Install (or append to) a git post-commit hook that auto-syncs agent configs after every commit via `run_agent_sync.py`. |

### agent_generator.py — new helper module (Part 1)

- New file `C:\Users\malva\Optima\agent_generator.py`
- `generate_cursorrules(spec, project_path)` — `.cursorrules` with tech stack, prohibitions, architecture, conventions, scope, key decisions, and numbered rules
- `generate_agents_md(spec, project_path)` — `AGENTS.md` with full spec in agent-readable markdown
- `generate_claude_md(spec, project_path)` — `CLAUDE.md` with numbered rules section followed by tech stack, architecture, scope, file structure, and notes
- `generate_antigravity_config(spec, project_path)` — `.antigravity` as structured JSON (version, project metadata, constraints, tech_stack, scope, conventions, decisions)
- `get_agent_status(project_path)` — returns exists/last_modified/in_sync for each of the four config files

### sync_all_agents (Part 2)

- Generates all four configs, backs up existing `CLAUDE.md` with timestamp suffix
- Updates registry `last_agent_sync` field without breaking existing entries
- Returns a per-file `[✓]`/`[✗]` report
- Dispatcher keywords: `sync all agents`, `generate agent config`, `generate all agent`, `update all agent`, `sync agents for`

### sync_agent (Part 3)

- Accepts `cursor` → `.cursorrules`, `codex` → `AGENTS.md`, `claude` → `CLAUDE.md`, `antigravity` → `.antigravity`
- Dispatcher keywords: `sync cursor`, `sync codex`, `sync claude`, `sync antigravity`

### agent_status (Part 4)

- Shows `[✓]`/`[⚠]`/`[ ]` per config file with last-modified and in-sync indicator
- Reads `last_agent_sync` from registry
- Dispatcher keywords: `agent status`, `check agent`, `which agent`, `agent files`, `agent sync`

### Auto-sync on spec change (Part 5)

- `SpecFileHandler.on_modified()` calls `_auto_sync_agents()` when `trackpilot.yaml`/`trackpilot.yml` changes
- Skips silently if none of the four config files exist (no auto-creation for unsynced projects)
- Errors are logged but never crash the file watcher thread

### install_sync_hook + run_agent_sync.py (Part 6)

- New file `C:\Users\malva\Optima\run_agent_sync.py` — standalone hook script; mirrors `run_drift_check.py` pattern
- `install_sync_hook()` creates or appends to `.git/hooks/post-commit`
- Dispatcher keywords: `install sync hook`, `agent sync hook`, `sync hook`

---

## v0.6.0 (2026-06-29)

VS Code extension — see `vscode-extension/`. Adds a sidebar panel, spec explorer, drift history view, live spec violation checking, and status bar integration. Extension version 0.6.0 packaged as `optima-vscode-0.6.0.vsix`.

---

## v0.5.0 (2026-06-29)

### New tools (4 added)

| Tool | Description |
|------|-------------|
| `detect_drift(project, commits=1)` | AI drift detection on the most recent N commits using Groq (llama-3.3-70b-versatile) |
| `get_drift_history(project, limit=10)` | Show past drift events for a project, most recent first |
| `mark_drift_resolved(project, event_id, note)` | Mark a drift event as resolved in the persistent log |
| `install_drift_hook(project)` | Install a git post-commit hook for automatic drift detection |

### drift_engine.py — new helper module (Part 1)

- New file `C:\Users\malva\Optima\drift_engine.py` — all drift logic lives here, not imported as tools
- `get_recent_commits(project_path, n)` — reads `.git/logs/HEAD` directly, no subprocess; also reads `.git/COMMIT_EDITMSG` for the most recent commit's full message
- `get_diff_text(project_path, commits)` — builds a proxy diff by listing source files modified in the last 10 minutes; returns `(commit_list, diff_text)`
- `analyze_drift(diff_text, spec_text, project_name)` — calls Groq API with exact prompt from spec; strips markdown code fences from response; returns parsed JSON dict
- `save_drift_event(project, commit_info, analysis)` — appends an event to `~/.claude/optima_drift_log.json`; creates the file and parent dirs automatically
- `get_project_drift_events(project, limit)` — returns events for a project, most recent first
- `get_unresolved_recent_events(project, days)` — returns unresolved events within the last N days
- `mark_event_resolved(event_id_or_hash, project, note)` — matches by event ID or commit hash prefix; updates and re-saves the log
- Drift log stored at `~/.claude/optima_drift_log.json`; created automatically if absent

### detect_drift (Part 2)

- Resolves project name via registry; returns error if path missing
- Returns `_GROQ_KEY_MISSING` message (without crashing) if `GROQ_API_KEY` is unset
- Reads diff via `drift_engine.get_diff_text()`; loads spec via `load_spec()` + `format_spec_as_text()`
- Calls `drift_engine.analyze_drift()`; saves result via `drift_engine.save_drift_event()`
- Reports: `⚠ WARNING` / `🔴 CRITICAL` with numbered violation list (Rule / Evidence / Fix), or `✓ CLEAN`
- Dispatcher keywords: `detect drift`, `check drift`, `analyse`, `analyze`, `check commit`, or bare `drift` without history/resolve/hook in the command

### get_drift_history (Part 3)

- Calls `drift_engine.get_project_drift_events()` with `limit` parameter
- Each event formatted as: `YYYY-MM-DD HH:MM | hash | icon SEVERITY | N violations | RESOLVED/UNRESOLVED`
- Second line shows commit message and one-sentence summary
- Unresolved events include the resolve command for convenience
- Returns a helpful "no events yet" message when the log is empty for the project
- Dispatcher keywords: `drift history`, `show drift`, `past drift`, `drift log`

### mark_drift_resolved (Part 4)

- `event_id = ""` triggers a listing of all unresolved events with their IDs
- Matches event_id against both the 8-char UUID fragment and the 7-char commit hash prefix
- On success: shows event ID, commit hash + message, severity, and note
- On failure: returns clear message with a hint to run `get_drift_history()`
- Dispatcher keywords: `resolve drift`, `mark resolved`, `fix drift`, `dismiss`; extracts 7- or 8-char hex token from command as event_id

### get_session_context — drift alerts (Part 5)

- At startup of `get_session_context()`, calls `drift_engine.get_unresolved_recent_events(project, days=7)`
- If unresolved events exist, prepends a `=== DRIFT ALERTS ===` block before PROJECT OVERVIEW
- Shows up to 5 events with icon, date, commit hash, severity, and summary
- The section is completely suppressed (no output) when there are no unresolved events
- Wrapped in try/except — drift alerts never crash session context

### install_drift_hook (Part 6)

- Writes `.git/hooks/post-commit` (no extension) in the project's git directory
- Hook script: `#!/bin/sh` + `python "{optima_dir}/run_drift_check.py" "{project_path}"`; uses forward slashes for git-bash compatibility on Windows
- Returns early (without error) if the hook already references `run_drift_check.py`
- Sets executable permission bits on Unix-like systems
- New file `C:\Users\malva\Optima\run_drift_check.py` — standalone script invoked by the hook: loads `.env`, imports drift_engine, runs full drift check, appends to drift log, prints results to terminal
- Dispatcher keywords: `install hook`, `auto drift`, `drift hook`, `post commit`, `post-commit`

### General

- `SERVER_VERSION` updated to `"0.5.0"` — `health_check()` returns `"Optima v0.5.0"` and startup log says `"Optima v0.5.0 starting..."`
- `.env` loading: `from dotenv import load_dotenv; load_dotenv(Path(__file__).parent / ".env")` added at the very top of server.py imports; wrapped in try/except so startup never crashes if python-dotenv is not yet installed
- `drift_engine` imported at module level with try/except; `DRIFT_ENGINE_AVAILABLE` flag used to guard all drift tool calls
- `GROQ_KEY_MISSING` constant: `"Groq API key not found. Add GROQ_API_KEY to C:\Users\malva\Optima\.env to enable AI drift detection."`
- New dependencies added to `requirements.txt`: `groq>=0.9.0`, `python-dotenv>=1.0.0`
- `optima()` dispatcher: four new routing blocks added before the compare block; `"drift"` removed from the compare block keywords; help text updated with four new example commands
- All new tools return plain text strings, never raise unhandled exceptions to the MCP caller, and log errors to `trackpilot.log`
- All new file path operations use `pathlib.Path`
- Re-run `install.bat` to install `groq` and `python-dotenv`

---

## v0.4.0 (2026-06-28)

### New tools (3 added)

| Tool | Description |
|------|-------------|
| `search_spec(keyword)` | Search for a keyword across all registered projects' specs; returns matches grouped by project |
| `create_spec_from_template(project, template)` | Generate a `trackpilot.yaml` from a built-in template for common project types |
| `export_spec(project, format)` | Export the full spec as a Markdown file, CLAUDE.md, or PDF |

### search_spec (Part 1)

- Loads all registered projects from the registry
- For each project, loads the full combined spec via `load_spec()`
- Searches every non-private section for lines containing the keyword (case-insensitive, partial-word match)
- Returns matches grouped by project name, showing section key and matched line (truncated to 120 chars)
- Skips projects whose paths no longer exist — logs a warning, does not crash
- Returns `"No projects registered"` if registry is empty
- Returns `"No matches found"` with project count if keyword is absent everywhere
- Dispatcher keywords: `search`, `which project`, `lookup`
- Keyword extraction: strips the trigger phrase and passes the remainder to `search_spec()`

### create_spec_from_template (Part 2)

- Five built-in templates: `fastapi`, `react`, `fullstack`, `cli`, `mcp` (case-insensitive)
- Each template file starts with `# Generated by Optima v0.4 from {template} template. Fill in the sections marked with comments.`
- Templates include sensible defaults for tech stack, architecture constraints, conventions, and file structure
- Refuses to overwrite an existing `trackpilot.yaml` — returns a clear message with instructions
- Invalidates the spec cache after writing so the next `get_spec` reads fresh data
- After writing, lists four fields that still need manual input: `project.name`, `project.description`, `features.in_scope`, `api_contracts`
- Dispatcher: checks `"template" in cmd` before the existing `"create spec"` check to avoid routing conflicts
- If a template name is not found in the command, returns the full list of available templates with descriptions

### export_spec (Part 3)

**Markdown export (`format="markdown"`):**
- Saves `{project_name}_spec.md` to the project root
- Includes a table of contents with anchor links to each section
- Architecture decisions formatted as a pipe-separated markdown table (Decision | Reason | Date | Made By)
- Pipe characters in cell values are escaped with `\|`
- All sections: Goals, Tech Stack, Architecture, Scope, API Contracts, Conventions, Notes

**CLAUDE.md export (`format="claudemd"`):**
- Saves `CLAUDE.md` to the project root
- Backs up any existing `CLAUDE.md` to `{safe_name}CLAUDE_backup{timestamp}.md` before overwriting
- Opening paragraph: one-sentence project summary combining name, status, description, and primary goal
- `## Rules` section: numbered list combining prohibited technologies, architecture constraints, naming conventions, and other conventions — prefixed `PROHIBITED:`, `CONSTRAINT:`, `CONVENTION:`
- Invalidates the spec cache after writing

**PDF export (`format="pdf"`):**
- Saves `{project_name}_spec.pdf` to the project root
- Uses `reportlab` (lazy import inside the function — returns a clear install instruction if not available)
- Cover page: project name, "Project Specification" heading, description, status, export date, Optima version
- Decisions table uses `Paragraph` cells for proper text wrapping
- Table header row: dark navy background (#1a1a2e) with white text; alternating row shading
- Body text uses ReportLab's `Normal` style; all HTML entities (`&`, `<`, `>`) escaped before passing to `Paragraph`

### General

- `SERVER_VERSION` updated to `"0.4.0"` — `health_check()` returns `"Optima v0.4.0"` and startup logs `"Optima v0.4.0 starting..."`
- New dependency: `reportlab>=4.0.0` added to `requirements.txt` — re-run `install.bat` to install
- Module-level constants added: `_SPEC_TEMPLATES` (dict of 5 template strings), `_TEMPLATE_DESCRIPTIONS` (one-line description per template)
- Three private helper functions added: `_export_markdown()`, `_export_claudemd()`, `_export_pdf()` — not MCP tools, called by `export_spec()`
- `optima()` dispatcher updated with three new routing blocks; help text updated with 5 new example commands
- All new tools follow the same pattern: return plain text strings, never raise to MCP caller, log to `trackpilot.log`
- All file path operations use `pathlib.Path` throughout

---

## v0.3.0 (2026-06-28)

### New tools (4 added)

| Tool | Description |
|------|-------------|
| `update_spec_from_readme(project)` | Generate a `trackpilot.yaml` from existing README.md, CLAUDE.md, AGENTS.md, and other spec files |
| `compare_spec_to_code(project)` | Scan source code for violations of prohibited technologies, naming conventions, and out-of-scope features |
| `get_session_context(project)` | Return a single comprehensive briefing (overview, tech stack, constraints, scope, decisions, warnings, reminder) for the start of a Claude Code session |
| `get_diff_summary(project, commits)` | Full implementation replacing the v0.2 stub — reads `.git/logs/HEAD` directly, no subprocess |

### get_diff_summary — full implementation (Part 1)

- Replaced the v0.2 stub with a complete implementation that reads `.git/logs/HEAD` directly as a plain text file
- No subprocess, no external git library — pure Python file I/O only
- Parses each reflog line to extract: short commit hash (7 chars), author name, Unix timestamp (converted to `YYYY-MM-DD HH:MM`), and commit message
- Filters to commit entries only (skips checkout, reset, rebase entries)
- For the most recent commit, also reads `.git/COMMIT_EDITMSG` for the full message
- Returns commits in reverse chronological order (most recent first)
- Returns `"This directory is not a git repository or has no commits yet"` if `.git/logs/HEAD` does not exist
- All file read errors return a clear message, never crash

### update_spec_from_readme (Part 2)

- Reads all spec-related files discoverable by `find_spec_sources` (excluding any existing trackpilot.yaml)
- Extracts: goal lists, feature lists, out-of-scope items, architecture constraints, conventions, API contracts, notes
- Detects tech stack by scanning for 30+ technology keywords (Python, React, Docker, PostgreSQL, etc.)
- Guards against overwriting an existing `trackpilot.yaml` — returns an error message with instructions
- Generated file includes a `# Generated by TrackPilot v0.3` comment header and a `generated_from` field listing source files
- Returns a summary of which sections were populated and which were left empty

### compare_spec_to_code (Part 3)

- Scans `.py`, `.js`, `.ts`, `.jsx`, `.tsx`, `.java`, `.go`, `.rs`, `.rb`, `.php`, `.cs`, `.cpp`, `.h` files
- Skips: `node_modules`, `venv`, `.venv`, `__pycache__`, `.git`, `dist`, `build`, `.next`, `migrations`
- Skips files over 500 KB
- Checks `tech_stack.prohibited` against built-in patterns for common prohibited items (raw SQL, Redux, localStorage, floating point money) and generic import/identifier search for anything else
- Checks `conventions.naming` for snake_case Python filenames and camelCase React component filenames
- Checks `features.out_of_scope` keywords against filenames, function definitions, and comments
- Limits output to 50 violations maximum; reports the count if more exist
- Returns `"No constraints defined in spec to check against"` if the spec has no prohibited items, conventions, or out-of-scope features

### get_session_context (Part 4)

- Returns a structured briefing in this order: PROJECT OVERVIEW → TECH STACK → ACTIVE CONSTRAINTS → CURRENT SCOPE → RECENT DECISIONS → SPEC WARNINGS → SESSION REMINDER
- Works with both `trackpilot.yaml` (full structured data) and plain markdown spec files
- RECENT DECISIONS shows the last 5 `architecture.decisions` entries in reverse chronological order
- SPEC WARNINGS runs the same coverage checks as `validate_spec` inline
- SESSION REMINDER closes with: `"You are working on {name}. Stay within the defined tech stack and scope. Check the spec before making architectural decisions."`

### list_projects — 3-level-deep scan (Part 5)

- Now scans up to **3 directory levels deep** (was 1)
- Added scan roots: `~/Projects`, `~/dev`, `~/code` (in addition to existing Desktop, Documents, home)
- Skips at every level: `node_modules`, `venv`, `.venv`, `__pycache__`, `.git`, `dist`, `build`, `.next`, `AppData`, `Program Files`, `Windows`, `System32`
- **5-second timeout**: stops scanning and returns results found so far with a note if the deadline is reached
- Each result now shows whether the project is already registered in the TrackPilot registry and under what name

### Rename

- Renamed from TrackPilot to Optima — all user-facing strings, log messages, and health check output updated to reflect the new name

### General

- `SERVER_VERSION` updated to `"0.3.0"` — `health_check()` returns `"TrackPilot v0.3.0"` and startup logs `"TrackPilot v0.3.0 starting..."`
- Added `import time` (stdlib) — no new third-party dependencies
- New helper `_load_raw_yaml(path)` reads the raw `trackpilot.yaml` dict for tools that need structured access beyond what the flattened spec cache provides
- New module-level constants: `_SOURCE_EXTENSIONS`, `_SCAN_SKIP_DIRS`, `_LIST_PROJECTS_SKIP`, `_KNOWN_PROHIBITED` patterns, `_MAX_SCAN_FILE_BYTES`, `_MAX_VIOLATIONS`
- All new tools follow the same patterns as existing tools: return plain text strings, never raise unhandled exceptions to the MCP caller, log errors to `trackpilot.log`
- All file path operations use `pathlib.Path` throughout

---

## v0.2.0 (2026-06-27)

### New tools (7 added)

| Tool | Description |
|------|-------------|
| `register_project(name, path)` | Save a project to the persistent registry so it can be referenced by name in all other tools |
| `list_registered_projects()` | Show all registered projects with paths, spec format, and last_loaded timestamp |
| `update_section(project, section, content, mode)` | Write content back to trackpilot.yaml at a dot-notation path (e.g. `features.in_scope`) |
| `add_decision(project, decision, reason, made_by)` | Append a structured decision entry to `architecture.decisions` in trackpilot.yaml |
| `get_diff_summary(project, commits)` | Run git log and return a readable summary of the last N commits |
| `health_check()` | Full diagnostic report: version, uptime, registry, cache, watcher, log file |

### Project registry (Part 1)

- Persistent registry stored at `~/.claude/trackpilot_projects.json`
- `get_spec`, `get_section`, `validate_spec`, `find_spec_sources` now accept a registered project name as well as a full path
- `get_spec` updates `last_loaded` in the registry on every successful call
- Registry and backup directories are created automatically if they do not exist

### Write-back (Part 2)

- `update_section` writes to `trackpilot.yaml` using dot-notation paths (`features.in_scope`, `tech_stack.prohibited`, `notes`, etc.)
- Supports `append` mode (adds to list or concatenates) and `replace` mode (overwrites)
- Creates a timestamped backup at `~/.claude/trackpilot_backups/{project}_{timestamp}.yaml` before every write
- Invalidates the in-memory cache after writing so the next `get_spec` reads fresh data

### Decisions log (Part 3)

- `add_decision` appends structured YAML mappings (`decision`, `reason`, `date`, `made_by`) to `architecture.decisions`
- Auto-generates today's date in `YYYY-MM-DD` format
- Creates backup before writing, same as `update_section`

### File watcher with auto-reload (Part 4)

- Starts a background watchdog observer on server startup
- Watches `trackpilot.yaml`, `trackpilot.yml`, `CLAUDE.md`, `AGENTS.md`, `README.md` inside every registered project path
- On file change: invalidates the in-memory cache for that project; next `get_spec` call reads fresh from disk
- Gracefully skips project paths that no longer exist on disk
- New projects are added to the watcher immediately when `register_project` is called

### In-memory spec cache (Part 4)

- `load_spec` now checks a module-level cache before reading from disk
- Cache entries store the spec dict plus a `loaded_at` timestamp
- File watcher and write-back tools invalidate the cache when files change

### Git diff summary (Part 5)

- Uses `subprocess` only — no third-party git libraries
- 10-second timeout on all git commands
- Clear error messages for: git not installed, not a git repo, timeout

### Improved markdown parsing (Part 6)

- Bold headings (`**Tech Stack:**`, `**Constraints**`) are now recognised as section headings
- Plain label headings (`Tech Stack:`, `Constraints:`) are recognised if they map to a known section
- Blockquote lines (`> ...`) are captured and added to the `notes` section
- `## Rules` and `## Instructions` sections in CLAUDE.md now map to `constraints`
- Numbered lists and nested bullet lists are preserved verbatim in section bodies
- Inline code in constraints (backtick content) is preserved

### Health check (Part 7)

- `health_check()` reports version, uptime, per-project status, cache status, watcher status, log file location and size, registry path

### General

- All five v0.1 tools continue to work exactly as before — fully backward compatible
- New dependency: `watchdog>=3.0.0` (add with `pip install watchdog` or re-run `install.bat`)
- Server logs `TrackPilot v0.2.0 starting...` on startup for easy version confirmation
- All file path operations use `pathlib.Path`

---

## v0.1.0 (initial release)

### Tools (5)

| Tool | Description |
|------|-------------|
| `get_spec(project_path)` | Combines all spec sources into a single formatted view |
| `get_section(project_path, section)` | Returns one section by name (e.g. `tech_stack`, `goals`) |
| `list_projects()` | Scans Desktop, Documents, and home directory for projects with spec files |
| `validate_spec(project_path)` | Reports which key areas are documented and which are missing |
| `find_spec_sources(project_path)` | Lists every spec-related file found with format and confidence score |

### Supported file formats

`trackpilot.yaml`, `CLAUDE.md`, `AGENTS.md`, `README.md`, `requirements.md`, `spec.md`, `docs/*.md`, keyword-matched `.md`/`.txt` files, `package.json`, `pyproject.toml`

### Features

- Multi-source merging with per-chunk attribution
- Monorepo detection
- Files over 100 KB truncated to first 10,000 characters
- Error resilience: malformed files return error messages, never crash
- Path resolution: relative paths, `~` expansion, absolute paths
