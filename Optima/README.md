# Optima

A local MCP server for Claude Code that gives it a persistent, queryable source of truth for your project requirements.

## What problem it solves

Claude Code forgets earlier decisions as sessions grow long. Optima solves this by running a local MCP server that reads your project's spec files and exposes them as tools Claude Code can call at any time. You can ask "what's out of scope?" or "what's the tech stack?" and get a grounded, consistent answer — not a hallucination from training data.

Optima works with whatever you already have. It is not limited to its own format. If your project has a `README.md`, a `CLAUDE.md`, an `AGENTS.md`, or any markdown file with structured headings, Optima will read it.

In v0.2, Optima also lets you **register projects by name**, **write back to specs**, **log architecture decisions**, **auto-reload on file save**, and **query git history**.

In v0.3, Optima adds **session context briefings**, **code vs spec comparison**, **spec generation from existing files**, and a **full git history reader** (no subprocess).

In v0.4, Optima adds **cross-project spec search**, **spec generation from built-in templates** (fastapi, react, fullstack, cli, mcp), and **spec export** to Markdown, CLAUDE.md, and PDF.

In v0.5, Optima adds **AI drift detection** — automatically checking whether your code changes comply with your project spec using the Groq API. Drift events are logged persistently, shown as alerts at session start, and can be triggered automatically via a git post-commit hook.

In v0.6, Optima adds a **VS Code extension** with a sidebar panel showing your live spec, drift history, session context, and a status bar indicator.

In v0.7, Optima adds **multi-agent support** — generating agent config files (`.cursorrules`, `AGENTS.md`, `CLAUDE.md`, `.antigravity`) from your spec so every AI coding assistant in your workflow stays in sync with the same rules.

In v0.8, Optima adds a **local web dashboard** at `http://localhost:7842` — a React SPA with project cards, drift timeline, decisions log, spec editor, and analytics charts.

In v0.9, Optima adds **spec intelligence** — five MCP tools that analyse how well the codebase matches the spec, detect contradictions, and infer missing constraints from code patterns.

---

## Change Log (v0.12)

Optima keeps a local record of **who changed which lines of which file** in every registered project:

| Sr. no. | Editor | Date & time | File | Lines | Lines +/− |
|---|---|---|---|---|---|
| 1 | AI Agent (Claude Code) | 02 Dec 2026, 16:12 | src/api/users.py | 12–18, 40 | +12 −3 |
| 2 | User | 02 Dec 2026, 16:05 | README.md | 3 | +1 −1 |
| 3 | AI Agent (likely) | 02 Dec 2026, 15:58 | src/db.py | new (1–42) | +42 −0 |

See it with `optima: change log for <project>` (filters: `editor` = user / ai / confirmed / likely / claude / mcp, `file`, `since`, `until`, `limit`), in the VS Code sidebar's **CHANGE LOG** section, or in the full log panel (**Optima: Open Change Log**: filters, CSV export, click a row to open the file at that line).

### How attribution works

| Editor | How Optima knows | Confirmed? |
|---|---|---|
| **AI Agent (Claude Code)** | A Claude Code hook (`hooks/claude_change_hook.py`) runs after every Edit / Write / NotebookEdit and records the change. | yes |
| **AI Agent (via MCP)** | An Optima tool wrote the file (update_section, add_decision, sync_agent, export_spec, ...) while running as the MCP server, i.e. for an agent. | yes |
| **User** | Typed, pasted, undone or formatted in VS Code; files created / deleted / renamed from VS Code; Optima tools run through `cli.py` (the extension or a person). | yes |
| **AI Agent (likely)** | Inferred by the VS Code extension: an in-editor edit that inserts or replaces 3+ lines at once while the file is not the active editor or there was no keyboard/mouse activity in it for 2 s, and is not equal to the clipboard (a paste); or a change on disk that no confirmed source logged (matched by content hash after 3 s). | no, shown with a "likely" tag |

- **One row per burst**: consecutive changes by the same editor in the same file merge into one row until 30 s pass without a change (setting `optima.changeLog.burstSeconds`), the file changes, or the editor changes. Lines are post-change line numbers.
- **Not edits**: git operations (checkout, merge, rebase, reset, pull...) — changes on disk during one and for 3 s after are ignored. Format on save counts as part of the user's edit.
- **Never logged**: files ignored by the project's `.gitignore`, `.git/`, `node_modules`, `venv` / `.venv`, `dist`, `build`, `__pycache__`, binary files, files over 1 MB, anything under `~/.optima`.

### Set up

1. Install the Claude Code hook once (covers every project; edits outside registered, tracked projects are ignored):

   ```
   venv\Scripts\python.exe cli.py --tool install_change_hook --args "{\"scope\": \"user\"}"
   ```

   (or `optima: install change hook`, or the banner in the VS Code sidebar). It merges into `~/.claude/settings.json` (backed up first; your other hooks and settings are kept; running it twice changes nothing). `uninstall_change_hook` removes only Optima's entries. Use `"scope": "project", "project": "<name>"` to install into one project's `.claude/settings.local.json` instead.
2. Keep VS Code open with the Optima extension for User and "likely" detection.

### Privacy and control

- Everything stays on this computer: `~/.optima/changelog/<project-id>/log.jsonl` (append-only, one JSON object per change) plus snapshots of tracked text files used to compute line numbers (`snapshots/`, capped at 200 MB, least recently written evicted first). **The log holds metadata only** (paths, line numbers, counts, content hashes, session ids), never code.
- History older than 90 days is removed at startup (`optima.changeLog.retentionDays`).
- Pause a project: sidebar **Pause**, or `optima: pause tracking for <project>` (`set_change_tracking`). Resume the same way. Turn it off everywhere with the `optima.changeLog.enabled` setting.
- Delete a project's history and snapshots: **Clear history** in the full log, or `optima: clear change log for <project>`.

### Limitations

- VS Code must be open (with the Optima extension) for **User** and **"likely"** detection. Without it, only Claude Code (hook) and Optima's own writes are recorded.
- Edits made in other editors or tools outside VS Code show up as **AI Agent (likely)** — the extension only sees that the file changed on disk.
- Accepting a Copilot inline suggestion counts as **User** (it is a keyboard action in the active editor).
- Only Claude Code has confirmed attribution for now; other agents (Copilot agent mode, Cline, Cursor...) are detected as "likely".
- Changes made while VS Code was closed and not by Claude Code are not attributed: snapshots are refreshed silently when VS Code starts.
- The first Claude Code edit of a file that has no snapshot yet still gets exact lines (the hook snapshots the file just before the edit). A change to a file Optima has never seen is logged with Lines = "unknown".

## Spec Intelligence (v0.9)

Five new MCP tools for spec analysis:

| Command | What it does |
|---|---|
| `optima: spec coverage for <project>` | Score spec vs codebase (0–100) |
| `optima: spec conflicts for <project>` | Detect internal spec contradictions |
| `optima: suggest constraints for <project>` | Infer missing rules from code patterns |
| `optima: spec history for <project>` | Git commits that touched spec files |
| `optima: recommend improvements for <project>` | Full analysis + optional AI synthesis |

The **Intelligence** page in the web dashboard shows the same analysis visually with a health score ring, five coverage bars, a conflict list, and a "Run Analysis" button that suggests missing constraints.

`get_session_context` now includes a brief spec intelligence snapshot so Claude always sees the current coverage score and any prohibited-tech alerts at session start.

**How tech is checked (v0.12.1).** `tech_stack.required` / `prohibited` items are looked up in `tech_aliases.py`, a table mapping each technology to the evidence that proves it is used: package names in `requirements*.txt`, `pyproject.toml`, `setup.py` and `package.json` (anywhere in the tree, e.g. `backend/requirements.txt`), config files (`docker-compose.yml`, `compose.yaml`, `tsconfig.json`), source extensions, import statements, and URL schemes (`postgresql://`). Versions and parentheses are ignored ("PostgreSQL 15" → postgresql). A table entry is reported **found** or **missing**. Anything not in the table (prose such as "blocking I/O in tool handlers") falls back to a whole-word text search and is reported **unverified**: it is shown with its evidence but not counted in the score. If every item in a category is unverified the category scores 10/20. To teach Optima a new technology, add an entry to `tech_aliases.py`.

---

## Web Dashboard (v0.8)

Optima v0.8 includes a local web dashboard for browsing your projects, spec coverage, drift history, and architectural decisions.

**Start from Claude Code:**

```
optima: open dashboard
```

**Start manually:**

```bat
cd C:\path\to\Optima
venv\Scripts\python.exe dashboard\dashboard.py
```

Then open http://localhost:7842 in your browser.

**Dashboard pages:**

| Page | What it shows |
|------|---------------|
| Dashboard | Summary stats + project cards with coverage bars |
| Project Detail | Spec sections (collapsible), drift timeline, decisions table, agent sync status |
| Drift History | Filterable timeline with one-click resolve |
| Decisions Log | Sortable table of all architectural decisions |
| Analytics | Spec coverage, drift trend, decisions per project, most violated constraints |

**Build the frontend** (only from a source checkout; the Optima download already includes the built dashboard):

```bat
cd C:\path\to\Optima\dashboard\frontend
npm install
npm run build
```

---

## Multi-Agent Support (v0.7)

Optima v0.7 generates config files for all major AI coding assistants directly from your `trackpilot.yaml` spec:

| File | Agent |
|------|-------|
| `.cursorrules` | Cursor AI |
| `AGENTS.md` | OpenAI Codex and generic agents |
| `CLAUDE.md` | Claude Code |
| `.antigravity` | Antigravity |

**Generate all four configs at once:**

```
optima: sync all agents for MyProject
```

**Regenerate a single config:**

```
optima: sync cursor for MyProject
optima: sync claude for MyProject
```

**Check which configs are in sync:**

```
optima: agent status for MyProject
```

**Auto-sync after every commit** (append to post-commit hook):

```
optima: install sync hook for MyProject
```

Once the hook is installed, every `git commit` automatically regenerates all agent configs that already exist. Configs are not auto-created for projects that have never been synced — run `sync all agents` first.

**Backups.** Before overwriting an existing config whose content changes, `sync_agent`, `sync_all_agents` and auto-sync copy it to `~/.optima/backups/<project>_<file>_<timestamp><ext>` (e.g. `Optima_CLAUDE_20261202_210501.md`). Re-syncing an unchanged spec makes no backup. Each file opens with a summary built from `project.name`, `project.description` and the first `goals.primary` entry; sections with nothing in the spec are left out.

The file watcher also auto-syncs agent configs when you save `trackpilot.yaml`, without needing a commit.

---

## Quick start

**1. Run the installer.** It needs Python 3.12 (3.11 and 3.13 also work). On Windows it uses `py -3.12`; if that is missing it tells you to run `py install 3.12`.

```
install.bat            (Windows)
./install.sh           (macOS / Linux)
```

It creates `venv`, installs `requirements.txt` and `dashboard/requirements.txt`, records the install folder in `~/.optima/install_location.txt` (used by the VS Code extension), and registers Optima with Claude Code if the `claude` command is available. Claude Code is optional: without it, use the VS Code extension or `cli.py`. Add `--dry-run` to see every step without changing anything, or `--rebuild` to rebuild a venv made with another Python version.

**2. Check it works:** `venv\Scripts\python.exe cli.py health` (macOS/Linux: `venv/bin/python cli.py health`).

**3. With Claude Code:** restart it. All Optima tools will be available immediately. If the installer skipped registration, run the `claude mcp add optima ...` command it printed.

**4. Register your first project:**

```
register_project('OutreachOS', 'C:\Users\me\OutreachOS')
```

After registering, use the name everywhere instead of the full path.

---

## Running the server manually

```
venv\Scripts\python.exe server.py
```

Errors and info messages are logged to `trackpilot.log` in this folder.

---

## All tools (v0.5 — 21 total)

### Spec reading (v0.1, unchanged)

| Tool | Description |
|------|-------------|
| `get_spec(project_path)` | Combines all spec sources into a single formatted view. Accepts a registered project name or a full path. Defaults to CWD. |
| `get_section(project_path, section)` | Returns one section by name (e.g. `tech_stack`, `goals`, `out_of_scope`). |
| `list_projects()` | Scans Desktop, Documents, and home directory for projects with spec files. |
| `validate_spec(project_path)` | Reports which key areas (goals, tech stack, constraints, scope, architecture) are documented and which are missing. |
| `find_spec_sources(project_path)` | Lists every spec-related file found, its format, and a confidence score. |

> All five v0.1 tools now also accept a registered project name instead of a full path.

---

### Project registry (v0.2)

| Tool | Description |
|------|-------------|
| `register_project(name, path)` | Save a project to the persistent registry. Validates path exists. Updates if name already registered. |
| `list_registered_projects()` | Show all registered projects with paths, detected spec format, and last_loaded timestamp. |

**Registry location:** `~/.claude/trackpilot_projects.json`

**How name resolution works:** If the argument passed to `get_spec`, `get_section`, `validate_spec`, or `find_spec_sources` contains no path separators (`/`, `\`) or drive colon (`:`), it is treated as a project name and looked up in the registry. Otherwise it is treated as a file path.

**Example:**
```
register_project('OutreachOS', 'C:\Users\me\OutreachOS')

get_spec('OutreachOS')               ← uses registry
get_spec('C:\Users\me\OutreachOS') ← uses path directly (still works)
```

---

### Write-back (v0.2)

These tools write back to the project's `trackpilot.yaml`. They always create a timestamped backup before writing and invalidate the in-memory cache so the next `get_spec` reads fresh data.

#### `update_section(project, section, content, mode="append")`

Write content into any field in `trackpilot.yaml` using dot-notation paths.

| Parameter | Description |
|-----------|-------------|
| `project` | Registered name or full path |
| `section` | Dot-notation path: `features.in_scope`, `tech_stack.prohibited`, `notes`, `goals.primary` |
| `content` | String to write |
| `mode` | `"append"` (add to list or concatenate) or `"replace"` (overwrite) |

**Append to a list:**
```
update_section('OutreachOS', 'features.in_scope', 'Export contacts to CSV')
```

**Replace a whole section:**
```
update_section('OutreachOS', 'notes', 'Auth is deferred to v2.', mode='replace')
```

**Backups location:** `~/.claude/trackpilot_backups/{project}_{timestamp}.yaml`

> If the project does not have a `trackpilot.yaml`, the tool explains where to create one. Write-back does not work with README.md or CLAUDE.md.

#### `add_decision(project, decision, reason, made_by="")`

Append a structured architecture decision to `architecture.decisions` in `trackpilot.yaml`.

| Parameter | Description |
|-----------|-------------|
| `project` | Registered name or full path |
| `decision` | The decision made (e.g. "Use PostgreSQL over SQLite") |
| `reason` | Why this decision was made |
| `made_by` | Who made the decision (defaults to the name in `~/.optima/identity.json`, set during dashboard setup, or `user` if none is set) |

The date is generated automatically (today's date in `YYYY-MM-DD`).

**Example:**
```
add_decision('OutreachOS', 'Use PostgreSQL over SQLite', 'Need concurrent writes and JSON columns', 'Alex')
```

This produces a YAML entry like:
```yaml
architecture:
  decisions:
    - decision: Use PostgreSQL over SQLite
      reason: Need concurrent writes and JSON columns
      date: 2026-06-27
      made_by: Alex
```

---

### Git diff summary (v0.2)

#### `get_diff_summary(project, commits=5)`

Run `git log` inside the project directory and return a plain-English summary of what changed in the last N commits.

| Parameter | Description |
|-----------|-------------|
| `project` | Registered name or full path |
| `commits` | Number of commits to show (default 5) |

Output includes: short commit hash (7 chars), commit message, author, date, and files changed with lines added/removed.

Uses Python's `subprocess` module only — no third-party git libraries. Runs with a 10-second timeout.

Returns a clear error if: git is not on PATH, the directory is not a git repo, or the command times out.

**Example:**
```
get_diff_summary('OutreachOS', 10)
```

---

### Diagnostics (v0.2)

#### `health_check()`

Returns a full diagnostic report including:

- Optima version and server uptime
- Number of registered projects
- For each project: path, whether it exists on disk, spec format, cache status, whether the file watcher is watching it, last_loaded timestamp
- File watcher status (running / not running / not available)
- Number of paths currently watched
- Log file location and size
- Registry file location and backups directory

Never crashes — every check is wrapped in try/except.

**Example:**
```
health_check()
```

---

## File watcher and auto-reload (v0.2)

When the server starts, it automatically starts a background file watcher (using the `watchdog` library) that monitors all registered projects.

**Watched files:** `trackpilot.yaml`, `trackpilot.yml`, `CLAUDE.md`, `AGENTS.md`, `README.md`

**What happens on save:** The in-memory cache for that project is invalidated. The next `get_spec` call reads fresh from disk — no server restart needed.

**New projects** registered with `register_project` are added to the watcher immediately.

**Missing paths** are skipped gracefully — the server logs a warning and continues.

The file watcher runs in a daemon thread and does not block the MCP server. Check `health_check()` to confirm it is running.

---

## Supported file formats

Optima finds and combines all of the following — you do not need to migrate anything.

| Priority | File | How it's parsed |
|----------|------|-----------------|
| 1 (highest) | `trackpilot.yaml` | Full structured parse — all sections extracted |
| 2 | `README.md` | Markdown headings extracted as sections |
| 3 | `spec.md`, `requirements.md` (project root) | Markdown headings |
| 4 | Any other `.md` in the project root or `docs/` whose name contains `spec`, `requirements`, `scope` or `prd` (e.g. `api_spec.md`, `docs/PRD.md`) | Markdown headings |
| 5 | `package.json` | Extracts `description`, `dependencies`, `devDependencies`, `scripts` |
| 6 | `pyproject.toml`, `setup.py` | Extracts project name, description, dependencies |

Other docs (diagnostic notes, changelogs) and `requirements.txt` are not spec sources. `CLAUDE.md`, `AGENTS.md`, `.cursorrules` and `.antigravity` are generated by Optima, so they are not read back as sources, except by `update_spec_from_readme`, which imports an existing `CLAUDE.md` / `AGENTS.md` into a new `trackpilot.yaml`. Neither is `export_spec`'s markdown output: it starts with `<!-- generated by optima export_spec -->`, and any file with that first line is skipped. Exports from before v0.12.1 (no marker) are skipped when they are named `*_spec.md` and carry export_spec's `> Generated by Optima v…` header.

When multiple sources are found, they are **all loaded and merged**. Every piece of content is labelled with its source filename.

### v0.2 markdown parsing improvements

- **Bold headings** (`**Tech Stack:**`, `**Constraints**`) are recognised as section headings
- **Plain label headings** (`Tech Stack:`, `Constraints:`) are recognised where they map to a known section
- **Blockquote lines** (`> note text`) are captured under the `notes` section
- **`## Rules` and `## Instructions`** in CLAUDE.md now map to the `constraints` section
- **Numbered lists** (`1. 2. 3.`) are preserved verbatim in section bodies
- **Nested bullet lists** (indented with spaces/tabs) are preserved verbatim

---

## Creating a trackpilot.yaml for a new project

Copy `example/trackpilot.yaml` into your project folder and fill it in.

Minimal starter template:

```yaml
project:
  name: "My Project"
  description: ""
  status: "planning"

goals:
  primary: []
  secondary: []

tech_stack:
  required: []
  prohibited: []

architecture:
  pattern: ""
  decisions: []
  constraints: []

features:
  in_scope: []
  out_of_scope: []

api_contracts: []

conventions:
  naming: []
  file_structure: []
  other: []

notes: []
```

---

## Example prompts for Claude Code

**Register a project (do this once per project):**
```
register_project('OutreachOS', 'C:\Users\me\OutreachOS')
```

**At the start of a session:**
```
Load the spec for OutreachOS
What does the spec say about the tech stack?
What is explicitly out of scope for OutreachOS?
Are there any architectural constraints I should know about?
```

**Writing back:**
```
Add "Export contacts to CSV" to the in_scope features of OutreachOS
update_section('OutreachOS', 'tech_stack.prohibited', 'raw SQL — use ORM only')
add_decision('OutreachOS', 'Use Redis for sessions', 'Stateless API requirement')
```

**Git history:**
```
Show me what changed in OutreachOS in the last 10 commits
get_diff_summary('OutreachOS', 10)
```

**Diagnostics:**
```
health_check()
list_registered_projects()
```

**Mid-session checks:**
```
Before implementing this, check the out_of_scope section of OutreachOS
What does the spec say about conventions and naming?
Does the spec mention anything about the API contracts?
```

---

### v0.3 tools

#### `get_session_context(project)`

Call this **once at the start of every Claude Code session** to orient on the project. Returns a structured briefing with all key information in one call.

| Parameter | Description |
|-----------|-------------|
| `project` | Registered name or full path |

Output sections (in order):
1. **PROJECT OVERVIEW** — name, description, status, primary goal, spec sources
2. **TECH STACK** — required and prohibited technologies
3. **ACTIVE CONSTRAINTS** — architecture constraints, naming conventions
4. **CURRENT SCOPE** — in-scope features and explicitly out-of-scope items
5. **RECENT DECISIONS** — last 5 `architecture.decisions` entries, newest first
6. **SPEC WARNINGS** — any areas missing from the spec (same as `validate_spec`)
7. **SESSION REMINDER** — directive: `"You are working on {name}. Stay within the defined tech stack and scope..."`

Works with both `trackpilot.yaml` (full structured data) and plain markdown spec files. Falls back gracefully when sections are missing.

**Example:**
```
get_session_context('OutreachOS')
```

---

#### `update_spec_from_readme(project)`

Generate a `trackpilot.yaml` automatically from whatever spec files already exist in the project (README.md, CLAUDE.md, AGENTS.md, etc.). Useful for bootstrapping a structured spec from a project that only has markdown documentation.

| Parameter | Description |
|-----------|-------------|
| `project` | Registered name or full path |

**What it does:**
- Reads all files that `find_spec_sources` would return (excluding any existing trackpilot.yaml)
- Extracts goals, features, out-of-scope items, architecture patterns, constraints, conventions, and API contracts using heading and bullet-list detection
- Scans for 30+ technology keywords to populate `tech_stack.required`
- Writes a `trackpilot.yaml` with a `# Generated by Optima v0.3` header and a `generated_from` field

**Safety:** If a `trackpilot.yaml` already exists, the tool returns an error and does nothing. Delete the file manually to regenerate.

After generating, the tool reports which sections were populated and which are empty so you know what to fill in.

**Example:**
```
update_spec_from_readme('OutreachOS')
```

---

#### `compare_spec_to_code(project)`

Scan the project's source code for potential violations of the spec's constraints and return a grouped report.

| Parameter | Description |
|-----------|-------------|
| `project` | Registered name or full path |

**What it checks:**

| Category | Source in spec | How it's checked |
|----------|---------------|------------------|
| Prohibited technologies | `tech_stack.prohibited` | Built-in patterns for raw SQL, Redux, localStorage, floating-point money; generic import/identifier search for anything else |
| Convention violations | `conventions.naming` | Filename case checks for Python (snake_case) and React components (camelCase) |
| Scope creep | `features.out_of_scope` | Keyword matches in filenames, function definitions, and comments |

**Scanned file types:** `.py`, `.js`, `.ts`, `.jsx`, `.tsx`, `.java`, `.go`, `.rs`, `.rb`, `.php`, `.cs`, `.cpp`, `.h`

**Skipped directories:** `node_modules`, `venv`, `.venv`, `__pycache__`, `.git`, `dist`, `build`, `.next`, `migrations`

**Limits:** Files over 500 KB are skipped. Maximum 50 violations shown.

Returns `"No constraints defined in spec to check against"` if the spec has no `prohibited`, `conventions`, or `out_of_scope` entries.

**Example:**
```
compare_spec_to_code('OutreachOS')
```

---

#### `get_diff_summary(project, commits=5)` — v0.3 full implementation

Reads `.git/logs/HEAD` directly without using `subprocess` or any external process. Returns commit hash, date, author, and message in reverse chronological order.

| Parameter | Description |
|-----------|-------------|
| `project` | Registered name or full path |
| `commits` | Number of commits to show (default 5) |

**Implementation details:**
- Parses each line of `.git/logs/HEAD` manually — no git binary required
- Filters to commit entries only (skips checkout, reset, rebase reflog entries)
- For the most recent commit, reads `.git/COMMIT_EDITMSG` for the full message
- Returns `"This directory is not a git repository or has no commits yet"` if the log file is absent
- File list per commit is not available without subprocess — noted in output for older commits

**Example:**
```
get_diff_summary('Optima', 10)
```

---

### list_projects — v0.3 improvements

`list_projects()` now scans **3 levels deep** (was 1) and includes additional scan roots.

**Scan roots (Windows):**
- `~/Desktop`
- `~/Documents`
- `~` (home directory)
- `~/Projects` (if exists)
- `~/dev` (if exists)
- `~/code` (if exists)
- Any previously registered paths

**Skipped at every level:** `node_modules`, `venv`, `.venv`, `__pycache__`, `.git`, `dist`, `build`, `.next`, `AppData`, `Program Files`, `Windows`, `System32`

**Timeout:** Stops after 5 seconds and returns whatever was found, with a note.

**Registry status:** Each result now shows whether the project is already registered (and under what name) so you know what still needs `register_project`.

---

### v0.4 tools

#### `search_spec(keyword)`

Search for a keyword across **all registered projects'** specs in one call.

| Parameter | Description |
|-----------|-------------|
| `keyword` | Any word or partial word to search for — case-insensitive, partial match |

**What it searches:** Every section of every spec file found for each registered project. Skips projects whose paths no longer exist on disk.

**Output format:**
```
Search results for "PostgreSQL" across 2 project(s):

PROJECT: OutreachOS
  [tech_stack] "Required: PostgreSQL 15"
  [architecture] "Pattern: FastAPI + PostgreSQL + React"

1 match(es) found across 1 project(s).
```

**Example:**
```
search_spec('PostgreSQL')
search_spec('React')
```

**Optima dispatcher examples:**
```
optima: search for PostgreSQL
optima: which projects use React
optima: lookup FastAPI
```

---

#### `create_spec_from_template(project, template)`

Generate a `trackpilot.yaml` from a built-in template for common project types.

| Parameter | Description |
|-----------|-------------|
| `project` | Registered name or full path |
| `template` | Template name — case-insensitive: `fastapi`, `react`, `fullstack`, `cli`, `mcp` |

**Available templates:**

| Template | Description |
|----------|-------------|
| `fastapi` | FastAPI backend — Python, SQLAlchemy ORM, Pydantic v2, Alembic |
| `react` | React frontend — TypeScript, Vite, Tailwind CSS |
| `fullstack` | Full-stack web app — FastAPI + React + PostgreSQL + Docker Compose |
| `cli` | Command-line tool — Python, Click/Typer, Rich |
| `mcp` | MCP server — Python, fastmcp, stdio transport |

Each generated file starts with:
```
# Generated by Optima v0.4 from {template} template. Fill in the sections marked with comments.
```

**Safety:** Refuses to overwrite an existing `trackpilot.yaml`. Returns a clear error if the file already exists — use `update_section()` to modify it or delete it manually.

After writing, reports which fields still need to be filled in: `project.name`, `project.description`, `features.in_scope`, `api_contracts`.

**Example:**
```
create_spec_from_template('MyProject', 'fastapi')
create_spec_from_template('C:\\Users\\me\\NewApp', 'fullstack')
```

**Optima dispatcher examples:**
```
optima: create spec for MyProject using fastapi template
optima: new spec from fullstack template for MyProject
optima: template mcp for MyProject
```

---

#### `export_spec(project, format="markdown")`

Export the full project spec as a formatted file saved to the project root.

| Parameter | Description |
|-----------|-------------|
| `project` | Registered name or full path |
| `format` | `"markdown"` (default), `"claudemd"`, or `"pdf"` |

**Markdown export (`format="markdown"`):**
- Filename: `{project_name}_spec.md`
- First line is `<!-- generated by optima export_spec -->`, so spec discovery never reads the export back as a source
- Includes a table of contents with anchor links
- Decisions formatted as a markdown table (Decision / Reason / Date / Made By)
- All sections: Goals, Tech Stack, Architecture, Scope, API Contracts, Conventions, Notes

**CLAUDE.md export (`format="claudemd"`):**
- Filename: `CLAUDE.md` saved to project root
- If `CLAUDE.md` already exists, backs it up to `{project_name}CLAUDE_backup{timestamp}.md` before overwriting
- Includes a `## Rules` section with all constraints, prohibited technologies, and conventions as a numbered list — Claude Code pays special attention to `## Rules` sections
- Format: opening summary paragraph, then Tech Stack → Rules → Architecture → Scope → Notes

**PDF export (`format="pdf"`):**
- Filename: `{project_name}_spec.pdf`
- Requires `reportlab` — included in `requirements.txt`; run `install.bat` to install
- Cover page with project name, status, description, export date
- Decisions rendered as a styled table
- Professional typesetting using A4 page size

After exporting, returns the full file path and size in KB.

**Examples:**
```
export_spec('OutreachOS', 'markdown')
export_spec('OutreachOS', 'claudemd')
export_spec('OutreachOS', 'pdf')
```

**Optima dispatcher examples:**
```
optima: export OutreachOS as markdown
optima: generate pdf for OutreachOS
optima: create claudemd for OutreachOS
optima: save OutreachOS as pdf
```

---

## AI Drift Detection Setup

Drift detection uses the **Groq API** (free tier available) to check whether your recent code changes violate your project spec.

### 1. Get a free Groq API key

1. Go to [console.groq.com](https://console.groq.com) and create a free account
2. Navigate to **API Keys** and create a new key
3. Copy the key (starts with `gsk_...`)

### 2. Create the .env file

Create `.env` in your Optima folder (next to `server.py`) with this content:

```
GROQ_API_KEY=gsk_your_key_here
# Optional: which Groq model to use (default: openai/gpt-oss-120b).
# If Groq retires a model, change this line; no code change is needed.
# Current models: https://console.groq.com/docs/models
# GROQ_MODEL=openai/gpt-oss-120b
```

See `.env.example` for a template.

### 3. Re-run install.bat

```
install.bat
```

This installs `groq` and `python-dotenv`. Restart Claude Code after running it.

### 4. Run your first drift check

```
optima: detect drift in OutreachOS
```

Or run it directly after committing:
```
detect_drift('OutreachOS')
```

---

### v0.5 tools

#### `detect_drift(project, commits=1)`

Run AI drift detection on the most recent N commits of a project.

| Parameter | Description |
|-----------|-------------|
| `project` | Registered name or full path |
| `commits` | Number of recent commits to analyse (default 1) |

**How it works:**
- Reads commit info from `.git/logs/HEAD` and `.git/COMMIT_EDITMSG` (no subprocess)
- Uses recently modified source files (last 10 minutes) as a proxy for what changed
- Sends the diff and full project spec to Groq (model from `GROQ_MODEL`, default `openai/gpt-oss-120b`)
- Saves the result to `~/.claude/optima_drift_log.json`
- Returns a formatted report with violation details and fix suggestions

**Output — violations found:**
```
=== Drift Detection Report — OutreachOS ===
Commit: abc1234 — "add user login"
Analysed: 2026-06-29 14:00

Status: ⚠ WARNING — 2 violations found

VIOLATIONS:
1. [WARNING] No raw SQL — ORM only
   Rule:     "No raw SQL — ORM only"
   Evidence: db.execute("SELECT * FROM users WHERE id = ?", user_id)
   Fix:      Use SQLAlchemy ORM: db.query(User).filter(User.id == user_id).first()

SUMMARY: One raw SQL call detected in auth router.
```

**Output — clean:**
```
=== Drift Detection Report — OutreachOS ===
Commit: abc1234 — "add user login"
Status: ✓ CLEAN — No spec violations detected.
SUMMARY: All changes comply with the project spec.
```

**Optima dispatcher examples:**
```
optima: detect drift in OutreachOS
optima: check last commit in OutreachOS
optima: analyse OutreachOS
optima: drift OutreachOS
```

> Run detect_drift **immediately after committing** for best results — it uses recently modified files (last 10 minutes) as a proxy for the diff since reading git objects without subprocess is complex.

---

#### `get_drift_history(project, limit=10)`

Return the drift event log for a project, most recent first.

| Parameter | Description |
|-----------|-------------|
| `project` | Registered name or full path |
| `limit` | Maximum events to return (default 10) |

**Output:**
```
=== Drift History — OutreachOS (last 10 events) ===

2026-06-29 14:00 | abc1234 | ⚠ WARNING | 2 violations | UNRESOLVED
  "add user login" — One raw SQL call and one naming violation.
  (to resolve: optima: resolve drift for OutreachOS a3f7c2b1)

2026-06-28 10:30 | def5678 | ✓ CLEAN | 0 violations | —
  "update dashboard layout"
```

**Optima dispatcher examples:**
```
optima: show drift history for OutreachOS
optima: drift history OutreachOS
optima: past drift for OutreachOS
```

---

#### `mark_drift_resolved(project, event_id="", note="")`

Mark a specific drift event as resolved in the persistent log.

| Parameter | Description |
|-----------|-------------|
| `project` | Registered name or full path |
| `event_id` | 8-char event ID or 7-char commit hash. Leave empty to list unresolved events. |
| `note` | Optional resolution note |

**Example — listing unresolved events first:**
```
mark_drift_resolved('OutreachOS')
```
Returns a list of all unresolved events with their IDs.

**Example — marking resolved:**
```
mark_drift_resolved('OutreachOS', 'a3f7c2b1', 'Fixed by switching to ORM in auth.py')
```

**Optima dispatcher examples:**
```
optima: resolve drift for OutreachOS abc1234
optima: mark drift resolved for OutreachOS
optima: dismiss drift in OutreachOS
```

---

#### `install_drift_hook(project)`

Install a git post-commit hook that runs drift detection automatically after every commit.

| Parameter | Description |
|-----------|-------------|
| `project` | Registered name or full path |

**What it does:**
- Writes `.git/hooks/post-commit` in the project's git directory
- The hook calls `run_drift_check.py` with the project path
- Prints a drift summary to the terminal immediately after each commit
- Saves all results to the drift log (viewable with `get_drift_history`)

**After installing, the developer sees this after each commit:**
```
[Optima Drift] ✓ CLEAN — No spec violations detected in commit abc1234
```
or:
```
[Optima Drift] WARNING — 1 violation(s) detected in commit abc1234
[Optima Drift] Raw SQL call detected in auth router
  1. [WARNING] No raw SQL — ORM only
```

**Optima dispatcher examples:**
```
optima: install drift hook for OutreachOS
optima: auto drift for OutreachOS
optima: post-commit hook for OutreachOS
```

**Drift log location:** `~/.claude/optima_drift_log.json`

---

## Edge cases

- **Binary files** — skipped silently
- **Files over 100 KB** — only the first 10,000 characters are read; a truncation note is appended
- **No spec files found** — returns a helpful message and a ready-to-use `trackpilot.yaml` template
- **Monorepos** — if subfolders each have their own spec files, they are listed separately
- **Malformed YAML / JSON / TOML** — returns an error message, never crashes
- **Project name not in registry** — returns a clear error listing all registered project names
- **No trackpilot.yaml for write-back** — explains that write-back requires trackpilot.yaml and gives the path to create one
- **git not installed** — `get_diff_summary` reads `.git/logs/HEAD` directly so it works without git on PATH; returns a clear message if the directory is not a git repo
- **trackpilot.yaml already exists** — `update_spec_from_readme` refuses to overwrite it; use `update_section` or delete and regenerate
- **No constraints in spec** — `compare_spec_to_code` returns a helpful message explaining what to add to the spec to enable checks
- **Source file over 500 KB** — skipped silently by `compare_spec_to_code`
- **list_projects scan timeout** — returns results found so far within 5 seconds with a note that the scan was time-limited
- **File watcher path no longer exists** — logged as a warning, server continues normally

---

## Troubleshooting

**Tools not appearing in Claude Code**
- Check that Claude Code was fully restarted after adding the MCP config
- Verify the paths in the config use double backslashes (`\\`)
- Run `server.py` manually and check for import errors

**Errors during tool calls**
- Check `trackpilot.log` in this folder for details
- Run `health_check()` for a full diagnostic

**File watcher not running**
- Re-run `install.bat` to ensure `watchdog` is installed
- Run `health_check()` — it will show whether watchdog is available

**`tomllib` not found**
- Optima needs Python 3.11+, where `tomllib` is built in. Re-run the installer; it offers to rebuild a venv made with an older Python.

---

## Known limitations (v0.5)

- `setup.py` is detected but not parsed — only its presence is noted
- Section matching in markdown files uses substring search, so very unusual heading names may not be categorised
- The file watcher only watches files in the registered project root (not subdirectories)
- The server has no authentication — it is designed for local use only
- Write-back (`update_section`, `add_decision`) only works with `trackpilot.yaml`, not README.md or CLAUDE.md
- `compare_spec_to_code` convention checks are limited to snake_case Python filenames and camelCase React component filenames; other naming conventions are not yet enforced
- `get_diff_summary` cannot list per-commit file changes without subprocess — file details are only shown for the most recent commit (via `COMMIT_EDITMSG`)
- `update_spec_from_readme` uses keyword/heading detection; generated specs should be reviewed and filled in manually before being relied upon
- `create_spec_from_template` does not create subdirectories — the project path must already exist
- `export_spec` PDF requires `reportlab`; if not installed, the tool returns a clear install instruction
- `export_spec` claudemd overwrites `CLAUDE.md` (after backing it up) — the backup file in the project root may be picked up by some markdown editors as a spec source, though Optima's file discovery ignores it
- `detect_drift` uses recently modified files (last 10 minutes) as a proxy for the git diff — run it immediately after committing for best results; files modified more than 10 minutes ago will not appear in the analysis
- AI drift detection requires a Groq API key and internet access; if the API call fails, the tool returns a clear error message and never crashes
- The drift log stores project names as-is; if a project is registered under a different name than `project_path.name`, events from `run_drift_check.py` (which uses `path.name`) may appear under a different name than events from `detect_drift()` (which uses the registry name)
- `install_drift_hook` on Windows: the post-commit hook runs in git's bundled shell (MSYS2); ensure `python` is on the PATH in that environment
