import json
import logging
import os
import re
import subprocess
import sys
import threading
import time
import webbrowser
from datetime import datetime, date
from pathlib import Path
from typing import Any

import yaml

# Ensure spec_loader is importable when server.py is run from any working directory
sys.path.insert(0, str(Path(__file__).parent))

# Load .env from the Optima directory before anything else that may need env vars
try:
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).parent / ".env")
except ImportError:
    pass  # python-dotenv not yet installed; GROQ_API_KEY may come from environment

from fastmcp import FastMCP

from spec_loader import (
    LOG_FILE,
    YAML_TEMPLATE,
    cache_invalidate,
    cache_status,
    discover_spec_files,
    is_spec_markdown_name,
    EXPORT_MARKER,
    format_spec_as_text,
    load_spec,
)
from formatting import md_table

try:
    import drift_engine as _drift_engine
    DRIFT_ENGINE_AVAILABLE = True
except ImportError:
    _drift_engine = None  # type: ignore
    DRIFT_ENGINE_AVAILABLE = False

try:
    import agent_generator as _agent_gen
    AGENT_GEN_AVAILABLE = True
except ImportError:
    _agent_gen = None  # type: ignore
    AGENT_GEN_AVAILABLE = False

try:
    import spec_intelligence as _spec_intel
    SPEC_INTEL_AVAILABLE = True
except ImportError:
    _spec_intel = None  # type: ignore
    SPEC_INTEL_AVAILABLE = False

try:
    from watchdog.observers import Observer as _WatchdogObserver
    from watchdog.events import FileSystemEventHandler as _WatchdogHandler
    WATCHDOG_AVAILABLE = True
except ImportError:
    _WatchdogObserver = None  # type: ignore
    _WatchdogHandler = object  # type: ignore
    WATCHDOG_AVAILABLE = False

logging.basicConfig(
    filename=str(LOG_FILE),
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
)
log = logging.getLogger("optima.server")

from version import VERSION as SERVER_VERSION  # noqa: E402
SERVER_START_TIME = datetime.now()

# Set to True by cli.py, which imports this module for a single call per process. There is no
# long-running server then, so health_check reports the mode instead of a meaningless uptime.
CLI_MODE = False

import changelog as _changelog  # noqa: E402  (stdlib only)


def _cl_editor() -> str:
    """Change Log editor for Optima's own writes: the MCP server acts for an agent, cli.py for a person."""
    return _changelog.EDITOR_USER if CLI_MODE else _changelog.EDITOR_MCP


def _cl_write(path: Path, content, tool: str) -> None:
    """
    Write a file into a project exactly as path.write_text(content, encoding="utf-8") (or
    write_bytes for bytes) would, then record it in the Change Log as a confirmed change.
    Recording never fails the tool; problems go to the log file.
    """
    path = Path(path)
    existed = path.exists()
    if existed:
        try:
            _changelog.ensure_snapshot(path)
        except Exception as e:
            log.warning("change log: snapshot of %s failed: %s", path, e)
    if isinstance(content, bytes):
        path.write_bytes(content)
    else:
        path.write_text(content, encoding="utf-8")
    try:
        _changelog.record_path(path, _cl_editor(), True, detail=tool, is_new=not existed)
    except Exception as e:
        log.warning("change log: could not record %s: %s", path, e)

# Registry and backup locations under ~/.optima/
REGISTRY_FILE = Path.home() / ".optima" / "registry.json"
BACKUP_DIR    = Path.home() / ".optima" / "backups"

# ---------------------------------------------------------------------------
# First-run migration: ~/.claude → ~/.optima
# ---------------------------------------------------------------------------

_OLD_REGISTRY  = Path.home() / ".claude" / "trackpilot_projects.json"
_OLD_DRIFT_LOG = Path.home() / ".claude" / "optima_drift_log.json"
_OLD_BACKUPS   = Path.home() / ".claude" / "trackpilot_backups"


def _migrate_optima_data() -> None:
    import shutil
    migrated: list[str] = []
    try:
        REGISTRY_FILE.parent.mkdir(parents=True, exist_ok=True)
        if _OLD_REGISTRY.exists() and not REGISTRY_FILE.exists():
            shutil.copy2(_OLD_REGISTRY, REGISTRY_FILE)
            migrated.append("registry")
    except Exception as exc:
        log.warning("Migration: registry copy failed: %s", exc)
    try:
        drift_dest = Path.home() / ".optima" / "drift_log.json"
        drift_dest.parent.mkdir(parents=True, exist_ok=True)
        if _OLD_DRIFT_LOG.exists() and not drift_dest.exists():
            shutil.copy2(_OLD_DRIFT_LOG, drift_dest)
            migrated.append("drift_log")
    except Exception as exc:
        log.warning("Migration: drift_log copy failed: %s", exc)
    try:
        if _OLD_BACKUPS.exists() and not BACKUP_DIR.exists():
            shutil.copytree(str(_OLD_BACKUPS), str(BACKUP_DIR))
            migrated.append("backups")
    except Exception as exc:
        log.warning("Migration: backups copy failed: %s", exc)
    if migrated:
        print(f"[Optima] Migrated {', '.join(migrated)} from ~/.claude to ~/.optima")


_migrate_optima_data()

# version= sets serverInfo.version in the MCP initialize result (FastMCP defaults it to its
# own library version).
mcp = FastMCP("optima", version=SERVER_VERSION)

COMMON_SCAN_PATHS = [
    Path.home() / "Desktop",
    Path.home() / "Documents",
    Path.home(),
]

REGISTERED_PATHS_FILE = Path(__file__).parent / "registered_paths.txt"

KEY_AREAS = {
    "goals":        ["goals", "requirements", "_raw", "_preamble"],
    "tech_stack":   ["tech_stack"],
    "constraints":  ["constraints", "architecture"],
    "scope":        ["features", "out_of_scope"],
    "architecture": ["architecture"],
}

WATCHED_FILENAMES = {
    "trackpilot.yaml", "trackpilot.yml",
    "CLAUDE.md", "AGENTS.md", "README.md",
}

# ---------------------------------------------------------------------------
# v0.3 — Source scanning constants
# ---------------------------------------------------------------------------

_SOURCE_EXTENSIONS = frozenset({
    ".py", ".js", ".ts", ".jsx", ".tsx", ".java", ".go", ".rs",
    ".rb", ".php", ".cs", ".cpp", ".h",
})

_SCAN_SKIP_DIRS = frozenset({
    "node_modules", "venv", ".venv", "__pycache__", ".git",
    "dist", "build", ".next", "migrations",
})

_LIST_PROJECTS_SKIP = frozenset({
    "node_modules", "venv", ".venv", "__pycache__", ".git",
    "dist", "build", ".next", "AppData", "Program Files", "Windows", "System32",
})

_MAX_SCAN_FILE_BYTES = 500 * 1024  # 500 KB
_MAX_VIOLATIONS = 50

_KNOWN_PROHIBITED: dict = {
    "raw sql": [
        re.compile(r"cursor\.execute", re.I),
        re.compile(r"raw_connection", re.I),
        re.compile(r"\.execute\s*\(['\"]?\s*(SELECT|INSERT|UPDATE|DELETE)\b", re.I),
    ],
    "redux": [
        re.compile(r"import[^'\"]*['\"]redux['\"]", re.I),
        re.compile(r"from\s+['\"]redux['\"]", re.I),
        re.compile(r"\buseSelector\b"),
        re.compile(r"\buseDispatch\b"),
        re.compile(r"\bcreateSlice\b"),
    ],
    "localstorage": [
        re.compile(r"\blocalStorage\s*\."),
        re.compile(r"\bsessionStorage\s*\."),
    ],
    "floating point money": [
        re.compile(r"\bfloat\s*\("),
    ],
}

# ---------------------------------------------------------------------------
# File watcher
# ---------------------------------------------------------------------------

_observer: Any = None
_observer_lock = threading.Lock()
_watched_paths: set[str] = set()


class SpecFileHandler(_WatchdogHandler):  # type: ignore
    def __init__(self, project_path: Path) -> None:
        if WATCHDOG_AVAILABLE:
            super().__init__()
        self.project_path = project_path.resolve()

    def on_modified(self, event: Any) -> None:
        if getattr(event, "is_directory", False):
            return
        changed_name = Path(event.src_path).name
        if changed_name in WATCHED_FILENAMES:
            cache_invalidate(self.project_path)
            log.info("Spec cache invalidated for %s (changed: %s)", self.project_path, changed_name)
            if changed_name in ("trackpilot.yaml", "trackpilot.yml"):
                try:
                    _auto_sync_agents(self.project_path)
                except Exception as e:
                    log.error("Auto-sync agents failed for %s: %s", self.project_path, e)


def _start_file_watcher() -> None:
    global _observer
    if not WATCHDOG_AVAILABLE:
        log.info("watchdog not installed — file watching disabled")
        return
    try:
        registry = _load_registry()
        projects = registry.get("projects", {})
        with _observer_lock:
            if _observer and _observer.is_alive():
                return
            _observer = _WatchdogObserver()
            _observer.daemon = True
            count = 0
            for name, info in projects.items():
                p = Path(info["path"])
                if not p.exists():
                    log.warning("Watcher: path not found, skipping '%s': %s", name, p)
                    continue
                _observer.schedule(SpecFileHandler(p), str(p), recursive=False)
                _watched_paths.add(str(p.resolve()))
                count += 1
            if count > 0:
                _observer.start()
                log.info("File watcher started for %d project(s)", count)
            else:
                log.info("File watcher: no valid paths to watch at startup")
    except Exception as e:
        log.error("Failed to start file watcher: %s", e)


def _add_watch_for_project(path: Path) -> None:
    global _observer
    if not WATCHDOG_AVAILABLE:
        return
    try:
        key = str(path.resolve())
        if key in _watched_paths:
            return
        with _observer_lock:
            if _observer is None or not _observer.is_alive():
                _observer = _WatchdogObserver()
                _observer.daemon = True
                _observer.start()
            _observer.schedule(SpecFileHandler(path), str(path), recursive=False)
            _watched_paths.add(key)
            log.info("File watcher: added watch for %s", path)
    except Exception as e:
        log.error("Failed to add watch for %s: %s", path, e)


def _is_path_watched(path: Path) -> bool:
    return str(path.resolve()) in _watched_paths


def _auto_sync_agents(project_path: Path) -> None:
    """Auto-sync agent configs after spec change. Skips if no config has been generated yet."""
    if not AGENT_GEN_AVAILABLE or _agent_gen is None:
        return
    agent_files = [
        project_path / ".cursorrules",
        project_path / "AGENTS.md",
        project_path / "CLAUDE.md",
        project_path / ".antigravity",
    ]
    if not any(f.exists() for f in agent_files):
        return
    try:
        spec = _load_raw_yaml(project_path)
    except Exception as e:
        log.error("Auto-sync: failed to load spec for %s: %s", project_path, e)
        return
    path_str = str(project_path)
    errors: list[str] = []
    for fname, gen_fn in [
        (".cursorrules", _agent_gen.generate_cursorrules),
        ("AGENTS.md", _agent_gen.generate_agents_md),
        ("CLAUDE.md", _agent_gen.generate_claude_md),
        (".antigravity", _agent_gen.generate_antigravity_config),
    ]:
        try:
            content = gen_fn(spec, path_str)
            _write_agent_file(project_path / fname, content, project_path.name, "auto_sync_agents")
        except Exception as e:
            errors.append(f"{fname}: {e}")
    if errors:
        log.error("Auto-sync agent configs for %s — errors: %s", project_path, "; ".join(errors))
    else:
        log.info("Auto-synced agent configs for %s after spec change", project_path)


# ---------------------------------------------------------------------------
# Registry helpers
# ---------------------------------------------------------------------------

def _load_registry() -> dict:
    if REGISTRY_FILE.exists():
        try:
            data = json.loads(REGISTRY_FILE.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {"projects": {}}
        except Exception:
            pass
    return {"projects": {}}


def _save_registry(registry: dict) -> None:
    REGISTRY_FILE.parent.mkdir(parents=True, exist_ok=True)
    REGISTRY_FILE.write_text(
        json.dumps(registry, indent=2, default=str),
        encoding="utf-8",
    )


def _backup_yaml(yaml_path: Path, project_name: str) -> Path:
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    safe_name = re.sub(r"[^\w\-]", "_", project_name)
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    backup_path = BACKUP_DIR / f"{safe_name}_{timestamp}.yaml"
    backup_path.write_bytes(yaml_path.read_bytes())
    return backup_path


def _agent_file_key(text: str) -> str:
    """Content of an agent file for change detection: line endings normalised and the
    .cursorrules "# Last synced:" timestamp dropped, so re-syncing an unchanged spec is
    not a change."""
    return "\n".join(
        line for line in text.replace("\r\n", "\n").split("\n")
        if not line.startswith("# Last synced:")
    ).rstrip("\n")


def _write_agent_file(file_path: Path, content: str, project_name: str, tool: str) -> str:
    """
    Write a generated agent config file (CLAUDE.md, AGENTS.md, .cursorrules, .antigravity).
    If the file exists and the new content differs, copy the old file to
    ~/.optima/backups/<project>_<file>_<timestamp><ext> first. Returns a note for the tool's
    report: "backed up → <path>", "unchanged", or "" for a new file. If the backup fails the
    error propagates and the existing file is left as it was.
    """
    note = ""
    if file_path.exists():
        old = file_path.read_bytes()
        if _agent_file_key(old.decode("utf-8", errors="replace")) == _agent_file_key(content):
            note = "unchanged"
        else:
            BACKUP_DIR.mkdir(parents=True, exist_ok=True)
            safe_name = re.sub(r"[^\w\-]", "_", project_name)
            label = re.sub(r"[^\w\-]", "_", file_path.stem.lstrip(".") or file_path.name.lstrip("."))
            ts = datetime.now().strftime("%Y%m%d_%H%M%S")
            backup = BACKUP_DIR / f"{safe_name}_{label}_{ts}{file_path.suffix}"
            n = 1
            while backup.exists():
                n += 1
                backup = BACKUP_DIR / f"{safe_name}_{label}_{ts}_{n}{file_path.suffix}"
            backup.write_bytes(old)
            note = f"backed up → {backup}"
            log.info("%s: backed up %s to %s", tool, file_path, backup)
    _cl_write(file_path, content, tool)
    return note


# ---------------------------------------------------------------------------
# Project resolution — accepts registered name OR full path
# ---------------------------------------------------------------------------

def _resolve_project(project: str) -> tuple[Path, str | None]:
    """
    Return (path, registry_name_or_None).
    If the string contains a path separator or drive colon → treat as path.
    Otherwise look up in the project registry.
    """
    if not project or not project.strip():
        return Path.cwd(), None
    p = project.strip()
    if any(c in p for c in ("/", "\\", ":")):
        return Path(p).expanduser().resolve(), None
    registry = _load_registry()
    projects = registry.get("projects", {})
    if p in projects:
        return Path(projects[p]["path"]), p
    names = list(projects.keys())
    if names:
        raise ValueError(
            f"Project '{p}' not found in registry.\n"
            f"Registered projects: {', '.join(names)}\n"
            f"Pass a full path or use register_project to add '{p}'."
        )
    raise ValueError(
        f"Project '{p}' not found (registry is empty).\n"
        f"Use register_project('{p}', 'C:\\\\path\\\\to\\\\project') to register it."
    )


def _set_yaml_value(data: dict, dot_path: str, content: str, mode: str) -> None:
    """Navigate dot-notation path and set/append value. Creates missing keys."""
    parts = dot_path.split(".")
    current = data
    for part in parts[:-1]:
        if part not in current or not isinstance(current.get(part), dict):
            current[part] = {}
        current = current[part]
    key = parts[-1]
    existing = current.get(key)
    if mode == "replace":
        current[key] = [content] if isinstance(existing, list) else content
    else:
        if isinstance(existing, list):
            existing.append(content)
        elif isinstance(existing, str) and existing:
            current[key] = existing + "\n" + content
        else:
            current[key] = [content]


# ---------------------------------------------------------------------------
# Path helpers kept for list_projects (v0.1 compat)
# ---------------------------------------------------------------------------

def _resolve_path(project_path: str) -> Path:
    if not project_path or not project_path.strip():
        return Path.cwd()
    return Path(project_path).expanduser().resolve()


def _load_registered_paths() -> list[Path]:
    if REGISTERED_PATHS_FILE.exists():
        try:
            lines = REGISTERED_PATHS_FILE.read_text(encoding="utf-8").splitlines()
            return [Path(line.strip()) for line in lines if line.strip()]
        except OSError:
            pass
    return []


# ---------------------------------------------------------------------------
# v0.3 helper — raw YAML loader
# ---------------------------------------------------------------------------

def _load_raw_yaml(path: Path) -> dict:
    """Load raw YAML dict from trackpilot.yaml / trackpilot.yml. Returns {} if absent or unparseable."""
    for name in ("trackpilot.yaml", "trackpilot.yml"):
        yaml_path = path / name
        if yaml_path.exists():
            try:
                data = yaml.safe_load(yaml_path.read_text(encoding="utf-8")) or {}
                return data if isinstance(data, dict) else {}
            except Exception as e:
                log.warning("_load_raw_yaml(%s): %s", yaml_path, e)
    return {}


def _is_scope_source(rel: str) -> bool:
    """
    May this spec source supply scope when trackpilot.yaml has none? Only clearly spec-like
    markdown: README, or a name containing spec / requirements / scope / prd as a word start
    (api_spec.md, docs/PRD.md, product-requirements.md). Arbitrary docs (diagnostic notes,
    changelogs) and requirements.txt (pip dependencies) are never used.
    """
    return is_spec_markdown_name(Path(rel).name)


# ---------------------------------------------------------------------------
# MCP Tools — v0.1 (all five preserved, now also accept project names)
# ---------------------------------------------------------------------------

@mcp.tool()
def get_spec(project_path: str = "") -> str:
    """
    Find all spec/requirement sources in the given project path (or registered
    project name), combine them into a unified view, and return the full combined
    spec as formatted text. Labels each piece of content with its source file.
    If no path is given, uses the current working directory.
    """
    try:
        path, registry_name = _resolve_project(project_path)
        if not path.exists():
            return f"Path does not exist: {path}"
        if not path.is_dir():
            return f"Path is not a directory: {path}"
        spec = load_spec(path)
        if registry_name:
            try:
                registry = _load_registry()
                registry["projects"][registry_name]["last_loaded"] = datetime.now().isoformat()
                _save_registry(registry)
            except Exception as e:
                log.error("Failed to update last_loaded for '%s': %s", registry_name, e)
        return format_spec_as_text(spec, path)
    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("get_spec(%s): %s", project_path, e, exc_info=True)
        return f"Error loading spec for '{project_path}': {e}"


@mcp.tool()
def get_section(project_path: str, section: str) -> str:
    """
    Return a single named section from the spec (e.g. goals, tech_stack,
    out_of_scope). Accepts a full path or a registered project name.
    Searches across all found spec files for content matching that section name.
    """
    try:
        path, _ = _resolve_project(project_path)
        if not path.exists():
            return f"Path does not exist: {path}"
        if not path.is_dir():
            return f"Path is not a directory: {path}"

        spec = load_spec(path)
        sections = spec.get("sections", {})

        section_key = section.lower().strip().replace(" ", "_")
        matches: list[dict] = []

        if section_key in sections:
            matches = sections[section_key]
        else:
            for key, entries in sections.items():
                if not key.startswith("_") and section_key in key.lower():
                    matches = entries
                    break

        if not matches:
            available = sorted(k for k in sections if not k.startswith("_"))
            return (
                f"Section '{section}' not found in spec at {path}.\n"
                f"Available sections: {', '.join(available) if available else 'none found'}\n"
                f"Sources searched: {', '.join(spec.get('sources', []))}"
            )

        lines = [f"=== Section: {section} (from {path.name}) ===\n"]
        for entry in matches:
            lines.append(f"[from {entry['source']}]")
            lines.append(entry["content"])
            lines.append("")
        return "\n".join(lines)
    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("get_section(%s, %s): %s", project_path, section, e, exc_info=True)
        return f"Error retrieving section '{section}': {e}"


@mcp.tool()
def list_projects() -> str:
    """
    Scan common Windows locations (Desktop, Documents, home, Projects, dev, code)
    up to 3 directory levels deep for folders containing recognisable spec files.
    Skips node_modules, venv, .git, AppData and similar irrelevant directories.
    Times out after 5 seconds and returns whatever was found with a note.
    Shows which projects are already registered in the Optima registry.
    """
    try:
        home = Path.home()
        scan_bases = [
            home / "Desktop",
            home / "Documents",
            home,
            home / "Projects",
            home / "dev",
            home / "code",
        ] + _load_registered_paths()

        registry = _load_registry()
        registered_by_path: dict[str, str] = {
            str(Path(info["path"]).resolve()): name
            for name, info in registry.get("projects", {}).items()
            if "path" in info
        }

        results: list[dict] = []
        seen: set[Path] = set()
        deadline = time.monotonic() + 5.0
        time_limited = False

        def _scan(directory: Path, depth: int) -> None:
            nonlocal time_limited
            if time_limited or time.monotonic() > deadline:
                time_limited = True
                return
            try:
                for candidate in sorted(directory.iterdir()):
                    if time_limited or time.monotonic() > deadline:
                        time_limited = True
                        return
                    if not candidate.is_dir():
                        continue
                    if candidate.name in _LIST_PROJECTS_SKIP or candidate.name.startswith("."):
                        continue
                    try:
                        rp = candidate.resolve()
                    except OSError:
                        continue
                    if rp in seen:
                        continue
                    seen.add(rp)

                    # Project discovery, not spec reading: a folder with only a CLAUDE.md /
                    # AGENTS.md is still a project worth listing.
                    spec_files = discover_spec_files(candidate, include_generated=True)
                    if spec_files:
                        file_names = [f.name for f, _, _ in spec_files]
                        confidences = {conf for _, _, conf in spec_files}
                        best = (
                            "high" if "high" in confidences
                            else ("medium" if "medium" in confidences else "low")
                        )
                        rp_str = str(rp)
                        is_registered = rp_str in registered_by_path
                        reg_name = registered_by_path.get(rp_str, "")
                        results.append({
                            "name": candidate.name,
                            "path": str(candidate),
                            "files": file_names,
                            "confidence": best,
                            "registered": is_registered,
                            "reg_name": reg_name,
                        })

                    if depth < 3:
                        _scan(candidate, depth + 1)
            except PermissionError:
                pass

        for base in scan_bases:
            if not base.exists() or not base.is_dir():
                continue
            _scan(base, 1)
            if time_limited:
                break

        if not results:
            scanned = "\n".join(f"  - {p}" for p in scan_bases if p.exists())
            msg = (
                "No projects with spec files found.\n\n"
                f"Scanned (up to 3 levels deep):\n{scanned}\n\n"
                "Create a trackpilot.yaml, CLAUDE.md, or README.md in your project folder.\n"
                "Or use register_project(name, path) to register a specific project."
            )
            if time_limited:
                msg += (
                    "\n\nScan time-limited — some projects may not appear. "
                    "Pass a path directly to get_spec() to load them manually."
                )
            return msg

        lines = [f"Found {len(results)} project(s) with spec files:\n"]
        lines.append(md_table(
            ["Project", "Registered", "Path", "Spec files", "Confidence"],
            [
                [
                    r["name"],
                    f"registered as '{r['reg_name']}'" if r["registered"] else "not registered",
                    r["path"],
                    ", ".join(r["files"]),
                    r["confidence"],
                ]
                for r in results
            ],
        ))
        lines.append("")

        if time_limited:
            lines.append(
                "Scan time-limited — some projects may not appear. "
                "Pass a path directly to get_spec() to load them manually."
            )
        return "\n".join(lines)
    except Exception as e:
        log.error("list_projects: %s", e, exc_info=True)
        return f"Error scanning for projects: {e}"


@mcp.tool()
def validate_spec(project_path: str = "") -> str:
    """
    Check whether the project has sufficient spec coverage.
    Reports which key areas (goals, tech stack, constraints, scope, architecture)
    are documented and which are missing. Accepts a full path or a registered name.
    """
    try:
        path, _ = _resolve_project(project_path)
        if not path.exists():
            return f"Path does not exist: {path}"
        if not path.is_dir():
            return f"Path is not a directory: {path}"

        spec = load_spec(path)

        if spec["no_specs_found"]:
            return (
                f"=== Spec Validation: {path} ===\n\n"
                "No spec files found. Nothing to validate.\n\n"
                "Get started by creating any of:\n"
                "  - trackpilot.yaml\n"
                "  - README.md (with ## Goals, ## Tech Stack etc. headings)\n"
                "  - a spec markdown file such as spec.md or docs/requirements.md"
            )

        sections = spec.get("sections", {})
        lines = [f"=== Spec Validation: {path} ===\n"]
        lines.append(f"Sources: {', '.join(spec.get('sources', []))}\n")

        covered: list[str] = []
        missing: list[str] = []

        for area, keys in KEY_AREAS.items():
            if any(k in sections for k in keys):
                covered.append(area)
            else:
                missing.append(area)

        lines.append("Coverage:\n")
        lines.append(md_table(
            ["Status", "Area"],
            [["[OK]", area] for area in covered] + [["[MISSING]", area] for area in missing],
        ))

        score = len(covered)
        total = len(KEY_AREAS)
        pct = int(score / total * 100)
        lines.append(f"\nScore: {score}/{total} key areas documented ({pct}%)")

        if missing:
            lines.append(f"\nMissing areas: {', '.join(missing)}")
            lines.append("Tip: Add ## headings in README.md or a spec .md file, or populate trackpilot.yaml.")
        else:
            lines.append("\nAll key areas are documented.")

        return "\n".join(lines)
    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("validate_spec(%s): %s", project_path, e, exc_info=True)
        return f"Error validating spec: {e}"


@mcp.tool()
def find_spec_sources(project_path: str = "") -> str:
    """
    Scan the project folder and return a list of all requirement-related files
    found, their format, and a confidence score (high, medium, low).
    Accepts a full path or a registered project name.
    """
    try:
        path, _ = _resolve_project(project_path)
        if not path.exists():
            return f"Path does not exist: {path}"
        if not path.is_dir():
            return f"Path is not a directory: {path}"

        files = discover_spec_files(path)

        if not files:
            return (
                f"No spec-related files found in: {path}\n\n"
                "Optima looks for:\n"
                "  [high]   trackpilot.yaml / trackpilot.yml\n"
                "  [high]   requirements.md, spec.md\n"
                "  [medium] README.md\n"
                "  [medium] Any .md in the project root or docs/ with 'spec', 'requirements', 'scope', or 'prd' in its name\n"
                "  [low]    package.json, pyproject.toml, setup.py\n"
                "CLAUDE.md, AGENTS.md, .cursorrules and .antigravity are generated by Optima and are not read as sources."
            )

        lines = [f"=== Spec Sources: {path} ===\n"]
        lines.append(f"Found {len(files)} source(s):\n")

        rows = []
        for file_path, fmt, confidence in files:
            try:
                size = file_path.stat().st_size
                size_str = f"{size:,} bytes"
            except OSError:
                size_str = "unknown"
            try:
                rel = str(file_path.relative_to(path))
            except ValueError:
                rel = str(file_path)
            rows.append([rel, fmt, confidence, size_str])
        lines.append(md_table(["File", "Format", "Confidence", "Size"], rows, ["", "", "", "right"]))
        lines.append("")

        return "\n".join(lines)
    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("find_spec_sources(%s): %s", project_path, e, exc_info=True)
        return f"Error scanning spec sources: {e}"


# ---------------------------------------------------------------------------
# MCP Tools — v0.2: Project Registry
# ---------------------------------------------------------------------------

@mcp.tool()
def register_project(name: str, path: str) -> str:
    """
    Save a project to the persistent registry so it can be referenced by name
    in all other tools. Validates that the path exists before saving.
    If a project with that name already exists, updates its path.
    """
    try:
        project_path = Path(path).expanduser().resolve()
        if not project_path.exists():
            return (
                f"Path does not exist: {project_path}\n"
                "Please provide a valid directory path."
            )
        if not project_path.is_dir():
            return f"Path is not a directory: {project_path}"

        registry = _load_registry()
        projects = registry.setdefault("projects", {})
        is_update = name in projects

        spec_files = discover_spec_files(project_path)
        spec_fmt = spec_files[0][1] if spec_files else "none"
        spec_names = [f.name for f, _, _ in spec_files]

        now = datetime.now().isoformat()
        projects[name] = {
            "path": str(project_path),
            "registered_at": projects[name].get("registered_at", now) if is_update else now,
            "last_loaded": projects[name].get("last_loaded") if is_update else None,
            "spec_format": spec_fmt,
        }
        _save_registry(registry)
        _add_watch_for_project(project_path)

        action = "updated" if is_update else "registered"
        lines = [f"Project '{name}' {action} successfully.", f"Path: {project_path}"]
        if spec_names:
            lines.append(f"Spec files found: {', '.join(spec_names)}")
            lines.append(f"Primary format: {spec_fmt}")
        else:
            lines.append("No spec files found yet — create a trackpilot.yaml or CLAUDE.md to get started.")
        lines.append(f"\nYou can now use '{name}' instead of the full path in any Optima tool.")
        return "\n".join(lines)
    except Exception as e:
        log.error("register_project(%s, %s): %s", name, path, e, exc_info=True)
        return f"Error registering project: {e}"


@mcp.tool()
def list_registered_projects() -> str:
    """
    Return all projects in the persistent registry with their paths, detected
    spec format, and last_loaded timestamp.
    """
    try:
        registry = _load_registry()
        projects = registry.get("projects", {})

        if not projects:
            return (
                "No projects registered yet.\n\n"
                "Use register_project to add one:\n"
                "  register_project(name='MyProject', path='C:\\\\Users\\\\me\\\\MyProject')\n\n"
                "After registering, you can use the name instead of the full path in any tool:\n"
                "  get_spec('MyProject')  instead of  get_spec('C:\\\\Users\\\\me\\\\MyProject')"
            )

        lines = [f"Registered projects ({len(projects)}):\n"]
        rows = []
        for name, info in projects.items():
            p = Path(info.get("path", ""))
            exists = p.exists()
            last_loaded = info.get("last_loaded")
            rows.append([
                name,
                info.get("path", "unknown"),
                "yes" if exists else "NO — path missing on disk",
                info.get("spec_format", "unknown"),
                info.get("registered_at", "unknown"),
                last_loaded if last_loaded else "never",
            ])
        lines.append(md_table(["Name", "Path", "Exists", "Spec format", "Registered", "Last loaded"], rows))
        lines.append("")
        lines.append("Tip: Use any registered name directly — e.g., get_spec('OutreachOS')")
        return "\n".join(lines)
    except Exception as e:
        log.error("list_registered_projects: %s", e, exc_info=True)
        return f"Error listing registered projects: {e}"


# ---------------------------------------------------------------------------
# MCP Tools — v0.2: Write-back
# ---------------------------------------------------------------------------

@mcp.tool()
def update_section(
    project: str,
    section: str,
    content: str,
    mode: str = "append",
) -> str:
    """
    Write content back to the project's trackpilot.yaml.
    project: registered name or full path.
    section: dot-notation path into the YAML (e.g. 'features.in_scope',
             'tech_stack.prohibited', 'notes', 'goals.primary').
    content: the string to write.
    mode: 'append' (add to list or concatenate) or 'replace' (overwrite).
    Creates a timestamped backup before writing. Only works with trackpilot.yaml.
    """
    try:
        path, registry_name = _resolve_project(project)
        if not path.exists():
            return f"Path does not exist: {path}"

        yaml_path = path / "trackpilot.yaml"
        if not yaml_path.exists():
            alt = path / "trackpilot.yml"
            if alt.exists():
                yaml_path = alt
            else:
                return (
                    f"No trackpilot.yaml found at: {path}\n"
                    "Write-back only works with trackpilot.yaml.\n"
                    f"Create one at: {path / 'trackpilot.yaml'}\n"
                    "Call get_spec on a project with no spec files to see the full template."
                )

        proj_name = registry_name or path.name
        backup_path = _backup_yaml(yaml_path, proj_name)

        try:
            data = yaml.safe_load(yaml_path.read_text(encoding="utf-8")) or {}
        except Exception as e:
            return f"Failed to read {yaml_path.name}: {e}"

        _set_yaml_value(data, section, content, mode)

        try:
            _cl_write(yaml_path, yaml.dump(data, default_flow_style=False, allow_unicode=True, sort_keys=False), "update_section")
        except Exception as e:
            return f"Failed to write {yaml_path.name}: {e}"

        cache_invalidate(path)

        return (
            f"Updated '{section}' in {yaml_path.name} (mode: {mode}).\n"
            f"Backup saved to: {backup_path}\n"
            "Cache invalidated — next get_spec call will reload from disk."
        )
    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("update_section(%s, %s): %s", project, section, e, exc_info=True)
        return f"Error updating section: {e}"


def _default_decision_author() -> str:
    """Name from ~/.optima/identity.json (set in the dashboard's setup), else "user"."""
    try:
        data = json.loads((Path.home() / ".optima" / "identity.json").read_text(encoding="utf-8"))
        name = str(data.get("name") or "").strip()
        if name:
            return name
    except Exception:
        pass
    return "user"


@mcp.tool()
def add_decision(
    project: str,
    decision: str,
    reason: str,
    made_by: str = "",
) -> str:
    """
    Append a structured decision entry to architecture.decisions in trackpilot.yaml.
    Each entry stores: decision, reason, date (today, auto-generated), made_by.
    made_by defaults to the name in ~/.optima/identity.json, or "user" if none is set.
    Creates a timestamped backup before writing.
    project: registered name or full path.
    """
    try:
        path, registry_name = _resolve_project(project)
        if not path.exists():
            return f"Path does not exist: {path}"

        yaml_path = path / "trackpilot.yaml"
        if not yaml_path.exists():
            alt = path / "trackpilot.yml"
            if alt.exists():
                yaml_path = alt
            else:
                return (
                    f"No trackpilot.yaml found at: {path}\n"
                    f"add_decision requires trackpilot.yaml. Create one at: {path / 'trackpilot.yaml'}"
                )

        proj_name = registry_name or path.name
        backup_path = _backup_yaml(yaml_path, proj_name)

        try:
            data = yaml.safe_load(yaml_path.read_text(encoding="utf-8")) or {}
        except Exception as e:
            return f"Failed to read {yaml_path.name}: {e}"

        entry = {
            "decision": decision,
            "reason": reason,
            "date": date.today().isoformat(),
            "made_by": (made_by or "").strip() or _default_decision_author(),
        }

        arch = data.setdefault("architecture", {})
        if not isinstance(arch, dict):
            data["architecture"] = {}
            arch = data["architecture"]
        decisions = arch.get("decisions")
        if not isinstance(decisions, list):
            decisions = []
        decisions.append(entry)
        arch["decisions"] = decisions

        try:
            _cl_write(yaml_path, yaml.dump(data, default_flow_style=False, allow_unicode=True, sort_keys=False), "add_decision")
        except Exception as e:
            return f"Failed to write {yaml_path.name}: {e}"

        cache_invalidate(path)

        return (
            f"Decision recorded in {yaml_path.name}:\n"
            f"  decision: {entry['decision']}\n"
            f"  reason:   {entry['reason']}\n"
            f"  date:     {entry['date']}\n"
            f"  made_by:  {entry['made_by']}\n\n"
            f"Backup saved to: {backup_path}\n"
            "Cache invalidated."
        )
    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("add_decision(%s): %s", project, e, exc_info=True)
        return f"Error adding decision: {e}"


# ---------------------------------------------------------------------------
# MCP Tools — v0.2: Git diff summary (full implementation replacing v0.2 stub)
# ---------------------------------------------------------------------------

@mcp.tool()
def get_diff_summary(project: str, commits: int = 5) -> str:
    """
    Read the last N git commits by parsing .git/logs/HEAD directly — no subprocess.
    Returns commit hash (7 chars), date, author, and message in reverse chronological
    order (most recent first). For the most recent commit, also reads COMMIT_EDITMSG.
    project: registered name or full path.
    commits: number of commits to show (default 5).
    """
    try:
        path, _ = _resolve_project(project)
        if not path.exists():
            return f"Path does not exist: {path}"

        head_log = path / ".git" / "logs" / "HEAD"
        if not head_log.exists():
            return "This directory is not a git repository or has no commits yet"

        try:
            raw_lines = head_log.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError as e:
            return f"Error reading git history: {e}"

        # Keep only commit entries (filter out checkouts, resets, rebases, etc.)
        commit_lines = [
            ln for ln in raw_lines
            if "\t" in ln and re.search(r"\tcommit", ln)
        ]

        if not commit_lines:
            return "No commit entries found in .git/logs/HEAD."

        # Most recent are at the bottom — take last N, then reverse for display
        selected = commit_lines[-commits:]
        selected.reverse()

        # COMMIT_EDITMSG holds the most recent commit's full message
        editmsg_content = ""
        editmsg_path = path / ".git" / "COMMIT_EDITMSG"
        if editmsg_path.exists():
            try:
                editmsg_content = editmsg_path.read_text(encoding="utf-8", errors="replace").strip()
            except OSError:
                pass

        output: list[str] = [
            f"=== Git History: {path.name} (last {len(selected)} commit(s)) ===\n"
        ]

        for i, line in enumerate(selected):
            try:
                before_tab, reflog_msg = line.split("\t", 1)
                tokens = before_tab.split()
                if len(tokens) < 5:
                    continue

                new_hash = tokens[1][:7]
                timestamp_str = tokens[-2]
                author_str = " ".join(tokens[2:-2])

                name_match = re.match(r"^(.+?)\s+<[^>]*>$", author_str)
                author_name = name_match.group(1) if name_match else author_str

                try:
                    date_str = datetime.fromtimestamp(int(timestamp_str)).strftime("%Y-%m-%d %H:%M")
                except (ValueError, OSError, OverflowError):
                    date_str = timestamp_str

                # reflog_msg format: "commit: message text" or "commit (initial): message"
                msg = reflog_msg
                colon_pos = reflog_msg.find(":")
                if colon_pos != -1:
                    msg = reflog_msg[colon_pos + 1:].strip()

                output.append(f"Commit:  {new_hash}")
                output.append(f"  Date:    {date_str}")
                output.append(f"  Author:  {author_name}")

                if i == 0 and editmsg_content:
                    output.append(f"  Message: {editmsg_content}")
                else:
                    output.append(f"  Message: {msg}")
                    output.append("  Files:   (file details available for most recent commit only)")

                output.append("")
            except Exception as parse_err:
                log.warning("get_diff_summary: skipping unparseable line: %s", parse_err)
                continue

        if len(output) <= 1:
            return "No parseable commit entries found in git history."

        return "\n".join(output)
    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("get_diff_summary(%s): %s", project, e, exc_info=True)
        return f"Error reading git history: {e}"


# ---------------------------------------------------------------------------
# MCP Tools — v0.2: Health check
# ---------------------------------------------------------------------------

@mcp.tool()
def health_check() -> str:
    """
    Return a full diagnostic report: version, uptime, registered projects,
    cache status, file watcher status, and log file info.
    Never crashes — wraps all checks in try/except.
    """
    lines = [f"=== Optima Health Check — v{SERVER_VERSION} ===\n"]

    try:
        lines.append(f"Version:  {SERVER_VERSION}")
        if CLI_MODE:
            lines.append("Mode:     CLI (no persistent server)")
        else:
            uptime = datetime.now() - SERVER_START_TIME
            total_s = int(uptime.total_seconds())
            h, rem = divmod(total_s, 3600)
            m, s = divmod(rem, 60)
            lines.append(f"Uptime:   {h}h {m}m {s}s")
    except Exception as e:
        lines.append(f"Version/Uptime: error ({e})")

    lines.append("")

    try:
        registry = _load_registry()
        projects = registry.get("projects", {})
        lines.append(f"Registered projects: {len(projects)}")
        lines.append("")
        rows = []
        for name, info in projects.items():
            try:
                p = Path(info.get("path", ""))
                exists = p.exists()
                last_loaded = info.get("last_loaded", "never")
                c_status = cache_status(p) if exists else "n/a"
                try:
                    watched = _is_path_watched(p)
                except Exception:
                    watched = False
                rows.append([
                    name,
                    str(p),
                    "yes" if exists else "NO — path missing",
                    info.get("spec_format", "unknown"),
                    c_status,
                    "yes" if watched else "no",
                    last_loaded if last_loaded else "never",
                ])
            except Exception as e:
                rows.append([name, f"error reading info ({e})", "", "", "", "", ""])
        if rows:
            lines.append(md_table(
                ["Project", "Path", "Exists", "Spec format", "Cache", "Watching", "Last loaded"], rows,
            ))
            lines.append("")
    except Exception as e:
        lines.append(f"Registry: error ({e})")

    try:
        if WATCHDOG_AVAILABLE:
            w_status = "running" if (_observer is not None and _observer.is_alive()) else "not running"
        else:
            w_status = "not available (run: pip install watchdog)"
        lines.append(f"File watcher: {w_status}")
        lines.append(f"Paths watched: {len(_watched_paths)}")
    except Exception as e:
        lines.append(f"File watcher: error ({e})")

    lines.append("")

    try:
        log_size = LOG_FILE.stat().st_size if LOG_FILE.exists() else 0
        lines.append(f"Log file:    {LOG_FILE}")
        lines.append(f"Log size:    {log_size:,} bytes")
    except Exception as e:
        lines.append(f"Log file: error ({e})")

    try:
        lines.append(f"Registry:    {REGISTRY_FILE}")
        lines.append(f"Backups dir: {BACKUP_DIR}")
    except Exception as e:
        lines.append(f"Registry/Backups: error ({e})")

    return "\n".join(lines)


# ---------------------------------------------------------------------------
# MCP Tools — v0.3: Generate spec from existing files
# ---------------------------------------------------------------------------

@mcp.tool()
def update_spec_from_readme(project: str) -> str:
    """
    Read all existing spec-related files in the project (README.md, CLAUDE.md,
    AGENTS.md, etc.) and generate a trackpilot.yaml from them automatically.
    Will not overwrite an existing trackpilot.yaml — returns a message instead.
    After generating, reports which sections were populated and which are empty.
    project: registered name or full path.
    """
    try:
        path, registry_name = _resolve_project(project)
        if not path.exists():
            return f"Path does not exist: {path}"
        if not path.is_dir():
            return f"Path is not a directory: {path}"

        yaml_path = path / "trackpilot.yaml"
        if yaml_path.exists():
            return (
                f"trackpilot.yaml already exists at {yaml_path}. "
                "Use update_section() to modify specific sections, or manually delete "
                "the file to regenerate it."
            )

        # Discover source files excluding any existing trackpilot yaml
        spec_files = [
            (f, fmt, conf)
            # Importing an existing CLAUDE.md / AGENTS.md into a new spec is this tool's job,
            # so it is the one spec reader that includes Optima's generated agent files.
            for f, fmt, conf in discover_spec_files(path, include_generated=True)
            if fmt != "trackpilot_yaml"
        ]

        if not spec_files:
            return (
                f"No source files found in {path} to generate from.\n"
                "Create a README.md or CLAUDE.md first, then run update_spec_from_readme again."
            )

        source_names = [f.name for f, _, _ in spec_files]

        # Read all source content for keyword scanning
        all_text = ""
        for file_path, _, _ in spec_files:
            try:
                all_text += file_path.read_text(encoding="utf-8", errors="replace") + "\n"
            except OSError:
                pass
        all_text_lower = all_text.lower()

        # Load parsed spec sections
        spec = load_spec(path, include_generated=True)
        sections = spec.get("sections", {})

        def _extract_list_items(text: str) -> list[str]:
            items: list[str] = []
            for ln in text.splitlines():
                stripped = ln.strip()
                if stripped.startswith(("-", "•", "*", "+")):
                    item = stripped.lstrip("-•*+").strip()
                    if item:
                        items.append(item)
                elif re.match(r"^\d+\.\s", stripped):
                    item = re.sub(r"^\d+\.\s+", "", stripped).strip()
                    if item:
                        items.append(item)
            return items

        # Detect tech stack by keyword mention
        _TECH_CAPS: dict[str, str] = {
            "python": "Python", "javascript": "JavaScript", "typescript": "TypeScript",
            "react": "React", "vue": "Vue", "angular": "Angular", "svelte": "Svelte",
            "node": "Node.js", "nodejs": "Node.js", "express": "Express",
            "fastapi": "FastAPI", "flask": "Flask", "django": "Django",
            "fastmcp": "FastMCP",
            "docker": "Docker", "kubernetes": "Kubernetes",
            "postgresql": "PostgreSQL", "postgres": "PostgreSQL",
            "mysql": "MySQL", "sqlite": "SQLite",
            "mongodb": "MongoDB", "redis": "Redis",
            "nginx": "Nginx", "tailwind": "Tailwind CSS", "bootstrap": "Bootstrap",
            "nextjs": "Next.js", "next.js": "Next.js", "nuxt": "Nuxt",
            "aws": "AWS", "azure": "Azure", "gcp": "GCP",
            "firebase": "Firebase", "supabase": "Supabase",
            "github": "GitHub", "gitlab": "GitLab",
        }
        seen_tech: set[str] = set()
        found_tech: list[str] = []
        for keyword, display in _TECH_CAPS.items():
            if keyword in all_text_lower and display not in seen_tech:
                seen_tech.add(display)
                found_tech.append(display)

        # Build YAML data structure
        proj_name = registry_name or path.name
        data: dict = {
            "project": {
                "name": proj_name,
                "description": "",
                "status": "active",
                "generated_from": source_names,
            },
            "goals": {"primary": [], "secondary": []},
            "tech_stack": {"required": found_tech, "prohibited": []},
            "architecture": {"pattern": "", "decisions": [], "constraints": []},
            "features": {"in_scope": [], "out_of_scope": []},
            "api_contracts": [],
            "conventions": {"naming": [], "file_structure": [], "other": []},
            "notes": [],
        }

        populated: list[str] = []

        if "goals" in sections:
            goal_text = "\n".join(e["content"] for e in sections["goals"])
            items = _extract_list_items(goal_text)
            if items:
                data["goals"]["primary"] = items[:5]
                populated.append("goals.primary")
            elif goal_text.strip():
                data["goals"]["primary"] = [goal_text.strip()[:200]]
                populated.append("goals.primary")

        if "architecture" in sections:
            arch_text = "\n".join(e["content"] for e in sections["architecture"])
            items = _extract_list_items(arch_text)
            if items:
                data["architecture"]["constraints"] = items[:5]
                populated.append("architecture.constraints")
            lc = arch_text.lower()
            if "microservic" in lc:
                data["architecture"]["pattern"] = "Microservices"
            elif "monolith" in lc:
                data["architecture"]["pattern"] = "Monolith"
            elif "mvc" in lc:
                data["architecture"]["pattern"] = "MVC"
            elif "rest" in lc and "api" in lc:
                data["architecture"]["pattern"] = "REST API"

        if "constraints" in sections:
            con_text = "\n".join(e["content"] for e in sections["constraints"])
            items = _extract_list_items(con_text)
            if items:
                existing = data["architecture"]["constraints"]
                data["architecture"]["constraints"] = (existing + items)[:10]
                if "architecture.constraints" not in populated:
                    populated.append("architecture.constraints")

        if "features" in sections:
            feat_text = "\n".join(e["content"] for e in sections["features"])
            items = _extract_list_items(feat_text)
            if items:
                data["features"]["in_scope"] = items[:10]
                populated.append("features.in_scope")

        if "out_of_scope" in sections:
            oos_text = "\n".join(e["content"] for e in sections["out_of_scope"])
            items = _extract_list_items(oos_text)
            if not items and oos_text.strip():
                items = [oos_text.strip()[:200]]
            if items:
                data["features"]["out_of_scope"] = items[:10]
                populated.append("features.out_of_scope")

        if "conventions" in sections:
            conv_text = "\n".join(e["content"] for e in sections["conventions"])
            items = _extract_list_items(conv_text)
            if items:
                data["conventions"]["other"] = items[:5]
                populated.append("conventions.other")

        if "api_contracts" in sections:
            api_text = "\n".join(e["content"] for e in sections["api_contracts"])
            items = _extract_list_items(api_text)
            if items:
                data["api_contracts"] = items[:10]
                populated.append("api_contracts")

        if "notes" in sections:
            notes_text = "\n".join(e["content"] for e in sections["notes"])
            if notes_text.strip():
                data["notes"] = [notes_text.strip()[:500]]
                populated.append("notes")

        if found_tech:
            populated.append("tech_stack.required")

        # Write the generated file
        header = (
            "# Generated by Optima v0.3 from existing project files."
            " Review and fill in missing sections.\n"
        )
        yaml_body = yaml.dump(data, default_flow_style=False, allow_unicode=True, sort_keys=False)
        try:
            _cl_write(yaml_path, header + yaml_body, "update_spec_from_readme")
        except OSError as e:
            return f"Error writing {yaml_path}: {e}"

        cache_invalidate(path)

        all_sections = [
            "goals.primary", "tech_stack.required", "tech_stack.prohibited",
            "architecture.constraints", "features.in_scope", "features.out_of_scope",
            "api_contracts", "conventions.other", "notes",
        ]
        empty = [s for s in all_sections if s not in populated]

        result: list[str] = [
            f"Generated trackpilot.yaml at: {yaml_path}",
            f"Source files used: {', '.join(source_names)}",
            "",
            "Sections populated:",
        ]
        for s in populated:
            result.append(f"  [OK]   {s}")
        if empty:
            result.append("\nSections left empty (fill in manually):")
            for s in empty:
                result.append(f"  [   ]  {s}")
        result.append("\nReview and fill in missing sections before relying on this spec.")
        return "\n".join(result)

    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("update_spec_from_readme(%s): %s", project, e, exc_info=True)
        return f"Error generating spec from readme: {e}"


# ---------------------------------------------------------------------------
# MCP Tools — v0.3: Code vs spec comparison
# ---------------------------------------------------------------------------

@mcp.tool()
def compare_spec_to_code(project: str) -> str:
    """
    Scan the project's source code and check it against the spec's prohibited
    technologies, naming conventions, and out-of-scope features. Returns a
    plain-text report grouped by violation category. Skips node_modules, venv,
    .git, dist, build, migrations. Files over 500 KB are skipped.
    project: registered name or full path.
    """
    try:
        path, registry_name = _resolve_project(project)
        if not path.exists():
            return f"Path does not exist: {path}"
        if not path.is_dir():
            return f"Path is not a directory: {path}"

        raw = _load_raw_yaml(path)
        prohibited: list = raw.get("tech_stack", {}).get("prohibited", []) or []
        conventions: dict = (
            raw.get("conventions", {})
            if isinstance(raw.get("conventions"), dict)
            else {}
        )
        out_of_scope: list = raw.get("features", {}).get("out_of_scope", []) or []

        if not prohibited and not conventions and not out_of_scope:
            return (
                "No constraints defined in spec to check against. "
                "Add tech_stack.prohibited, conventions, or features.out_of_scope "
                "to your trackpilot.yaml to enable this tool."
            )

        # Collect all source files recursively
        source_files: list[Path] = []

        def _collect(directory: Path) -> None:
            try:
                for item in sorted(directory.iterdir()):
                    if item.is_dir():
                        if item.name in _SCAN_SKIP_DIRS or item.name.startswith("."):
                            continue
                        _collect(item)
                    elif item.is_file() and item.suffix.lower() in _SOURCE_EXTENSIONS:
                        try:
                            if item.stat().st_size <= _MAX_SCAN_FILE_BYTES:
                                source_files.append(item)
                        except OSError:
                            pass
            except PermissionError:
                pass

        _collect(path)

        prohibited_viols: list[str] = []
        convention_viols: list[str] = []
        scope_viols: list[str] = []
        total_violations = 0

        def _add(container: list[str], text: str) -> bool:
            nonlocal total_violations
            if total_violations >= _MAX_VIOLATIONS:
                return False
            container.append(text)
            total_violations += 1
            return True

        def _rel(p: Path) -> str:
            try:
                return str(p.relative_to(path))
            except ValueError:
                return str(p)

        # ---- Prohibited technologies ----
        for item in prohibited:
            if total_violations >= _MAX_VIOLATIONS:
                break
            item_lower = str(item).lower()

            # Match against known pattern sets
            matched_key = next(
                (k for k in _KNOWN_PROHIBITED if k in item_lower or item_lower in k),
                None,
            )
            if matched_key:
                patterns = _KNOWN_PROHIBITED[matched_key]
            else:
                escaped = re.escape(item_lower)
                patterns = [
                    re.compile(r"import[^'\"]*" + escaped, re.I),
                    re.compile(r"from\s+['\"]" + escaped + r"['\"]", re.I),
                    re.compile(r"\b" + escaped + r"\b", re.I),
                ]

            for src in source_files:
                if total_violations >= _MAX_VIOLATIONS:
                    break
                try:
                    file_lines = src.read_text(encoding="utf-8", errors="replace").splitlines()
                except OSError:
                    continue
                rel = _rel(src)
                for lineno, line_text in enumerate(file_lines, 1):
                    for pat in patterns:
                        if pat.search(line_text):
                            truncated = line_text.strip()[:120]
                            _add(prohibited_viols, f"  [{item}] {rel}:{lineno}\n    {truncated}")
                            break

        # ---- Convention violations (naming) ----
        naming_rules: list = conventions.get("naming", []) or []
        for rule in naming_rules:
            if total_violations >= _MAX_VIOLATIONS:
                break
            rule_lower = str(rule).lower()
            if "snake_case" in rule_lower and "python" in rule_lower:
                for src in source_files:
                    if src.suffix.lower() != ".py":
                        continue
                    if re.search(r"[A-Z]", src.stem):
                        _add(
                            convention_viols,
                            f"  [snake_case for Python files] {_rel(src)}:0\n"
                            f"    Filename '{src.name}' uses uppercase letters (expected snake_case)",
                        )
            elif "camelcase" in rule_lower and any(
                kw in rule_lower for kw in ("react", "component", "jsx", "tsx")
            ):
                for src in source_files:
                    if src.suffix.lower() not in (".jsx", ".tsx"):
                        continue
                    if "_" in src.stem:
                        _add(
                            convention_viols,
                            f"  [camelCase for components] {_rel(src)}:0\n"
                            f"    Filename '{src.name}' contains underscores (expected camelCase)",
                        )

        # ---- Out-of-scope / scope creep ----
        for feature in out_of_scope:
            if total_violations >= _MAX_VIOLATIONS:
                break
            keywords = [w for w in re.split(r"\W+", str(feature).lower()) if len(w) > 3]
            if not keywords:
                continue

            for src in source_files:
                if total_violations >= _MAX_VIOLATIONS:
                    break
                fname_lower = src.stem.lower()
                for kw in keywords:
                    if kw in fname_lower:
                        _add(
                            scope_viols,
                            f"  [{feature}] {_rel(src)}:0\n"
                            f"    Filename matches out-of-scope keyword '{kw}'",
                        )
                        break

                if total_violations >= _MAX_VIOLATIONS:
                    break
                try:
                    file_lines = src.read_text(encoding="utf-8", errors="replace").splitlines()
                except OSError:
                    continue
                rel = _rel(src)
                for lineno, line_text in enumerate(file_lines, 1):
                    is_func = bool(re.search(
                        r"\b(def|function|func|void|public|private|class)\b",
                        line_text, re.I,
                    ))
                    is_comment = line_text.lstrip().startswith(("#", "//", "/*", "*"))
                    if not (is_func or is_comment):
                        continue
                    line_lower = line_text.lower()
                    for kw in keywords:
                        if kw in line_lower:
                            truncated = line_text.strip()[:120]
                            _add(
                                scope_viols,
                                f"  [{feature}] {rel}:{lineno}\n    {truncated}",
                            )
                            break

        # ---- Build report ----
        proj_name = registry_name or path.name
        report: list[str] = [
            f"=== compare_spec_to_code: {proj_name} ===\n",
            f"Files scanned: {len(source_files)}",
            f"Potential violations found: {total_violations}",
        ]
        if total_violations >= _MAX_VIOLATIONS:
            report.append(f"(Showing first {_MAX_VIOLATIONS} — more may exist)\n")
        else:
            report.append("")

        if prohibited_viols:
            report.append("--- Prohibited Technologies ---")
            report.extend(prohibited_viols)
            report.append("")

        if convention_viols:
            report.append("--- Convention Violations ---")
            report.extend(convention_viols)
            report.append("")

        if scope_viols:
            report.append("--- Possible Scope Creep ---")
            report.extend(scope_viols)
            report.append("")

        if not prohibited_viols and not convention_viols and not scope_viols:
            report.append("No violations found.\n")

        report.append(
            "These are potential violations for review — "
            "not all matches indicate actual problems. Use your judgement."
        )
        return "\n".join(report)

    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("compare_spec_to_code(%s): %s", project, e, exc_info=True)
        return f"Error comparing spec to code: {e}"


# ---------------------------------------------------------------------------
# MCP Tools — v0.3: Session context briefing
# ---------------------------------------------------------------------------

@mcp.tool()
def get_session_context(project: str) -> str:
    """
    Return a single comprehensive briefing for the start of a Claude Code session.
    Includes project overview, tech stack, active constraints, current scope,
    recent decisions, spec warnings, and a session reminder directive.
    Designed to be called once at the start of every session.
    project: registered name or full path.
    """
    try:
        path, registry_name = _resolve_project(project)
        if not path.exists():
            return f"Path does not exist: {path}"
        if not path.is_dir():
            return f"Path is not a directory: {path}"

        raw = _load_raw_yaml(path)
        spec = load_spec(path)
        sections = spec.get("sections", {})
        sources = spec.get("sources", [])
        has_yaml = bool(raw)

        out: list[str] = []

        # --- DRIFT ALERTS (v0.5) — prepended only when unresolved events exist ---
        try:
            if DRIFT_ENGINE_AVAILABLE and _drift_engine is not None:
                _drift_proj = registry_name or path.name
                _unresolved = _drift_engine.get_unresolved_recent_events(_drift_proj, days=7)
                if _unresolved:
                    out.append(f"=== DRIFT ALERTS ({len(_unresolved)} unresolved in last 7 days) ===")
                    for _e in _unresolved[:5]:
                        _ts = _e.get("timestamp", "")
                        try:
                            _dt = datetime.fromisoformat(_ts).strftime("%Y-%m-%d")
                        except Exception:
                            _dt = _ts[:10]
                        _ch = _e.get("commit_hash", "?")
                        _sev = _e.get("severity", "none").upper()
                        _summary = _e.get("summary", "")
                        _icon = "🔴" if _sev == "CRITICAL" else "⚠"
                        out.append(f"{_icon} {_dt} — commit {_ch} — {_sev}: {_summary}")
                    out.append("")
                    out.append(f'Run "optima: show drift history for {_drift_proj}" for full details.')
                    out.append("=========================================")
                    out.append("")
        except Exception as _de_err:
            log.debug("get_session_context: drift alerts failed (non-fatal): %s", _de_err)

        # --- PROJECT OVERVIEW ---
        out.append("=== PROJECT OVERVIEW ===")
        if has_yaml:
            proj = raw.get("project", {}) or {}
            out.append(f"Name:        {proj.get('name') or path.name}")
            out.append(f"Description: {proj.get('description') or '(not set)'}")
            out.append(f"Status:      {proj.get('status') or 'unknown'}")
            primary_goals = (raw.get("goals", {}) or {}).get("primary") or []
            if primary_goals:
                out.append(f"Goal:        {primary_goals[0]}")
            out.append(f"Spec:        {', '.join(sources) or 'trackpilot.yaml'}")
        elif "project" in sections:
            out.append(sections["project"][0]["content"])
            out.append(f"Spec sources: {', '.join(sources)}")
        else:
            out.append(f"Name: {path.name}")
            out.append(f"Spec sources: {', '.join(sources) if sources else 'none found'}")
            if not sources:
                out.append("(no spec files found — create a trackpilot.yaml or CLAUDE.md)")
        out.append("")

        # --- TECH STACK ---
        out.append("=== TECH STACK ===")
        if has_yaml:
            tech = raw.get("tech_stack", {}) or {}
            required = tech.get("required") or []
            prohibited = tech.get("prohibited") or []
            out.append(f"Required:   {', '.join(str(t) for t in required) if required else '(none specified)'}")
            out.append(f"Prohibited: {', '.join(str(t) for t in prohibited) if prohibited else '(none specified)'}")
        elif "tech_stack" in sections:
            for entry in sections["tech_stack"]:
                out.append(f"[from {entry['source']}]")
                out.append(entry["content"])
        else:
            out.append("(not specified in spec)")
        out.append("")

        # --- ACTIVE CONSTRAINTS ---
        out.append("=== ACTIVE CONSTRAINTS ===")
        constraint_items: list[str] = []
        if has_yaml:
            arch = raw.get("architecture", {}) or {}
            arch_constraints = arch.get("constraints") or []
            conv = raw.get("conventions", {}) or {}
            constraint_items = (
                [str(c) for c in arch_constraints]
                + [str(c) for c in (conv.get("naming") or [])]
                + [str(c) for c in (conv.get("other") or [])]
            )
        elif "constraints" in sections:
            constraint_items = [e["content"] for e in sections["constraints"]]
        elif "conventions" in sections:
            constraint_items = [e["content"] for e in sections["conventions"]]

        if constraint_items:
            for c in constraint_items[:10]:
                out.append(f"  - {c}")
        else:
            out.append("  (none specified)")
        out.append("")

        # --- CURRENT SCOPE ---
        # Source order: trackpilot.yaml features first. Only if the spec has no scope, fall back
        # to clearly spec-like files (README, *spec*/*requirements*/*scope*/*prd* markdown),
        # never arbitrary docs such as diagnostic notes. The source is always labelled.
        out.append("=== CURRENT SCOPE ===")
        features = (raw.get("features", {}) or {}) if has_yaml else {}
        in_scope = features.get("in_scope") or []
        out_of_scope = features.get("out_of_scope") or []
        fallback = {
            key: [e for e in sections.get(key, []) if _is_scope_source(e["source"])]
            for key in ("features", "out_of_scope")
        }
        if in_scope or out_of_scope:
            yaml_src = next(
                (s for s in sources if Path(s).name in ("trackpilot.yaml", "trackpilot.yml")), "trackpilot.yaml"
            )
            if in_scope:
                out.append(f"In scope [from {yaml_src}]:")
                for f in in_scope[:10]:
                    out.append(f"  + {f}")
            else:
                out.append("In scope: (not specified)")
            if out_of_scope:
                out.append(f"Out of scope [from {yaml_src}]:")
                for f in out_of_scope[:10]:
                    out.append(f"  - {f}")
            else:
                out.append("Out of scope: (not specified)")
        elif fallback["features"] or fallback["out_of_scope"]:
            for key in ("features", "out_of_scope"):
                if fallback[key]:
                    label = "In scope" if key == "features" else "Out of scope"
                    out.append(f"{label} [from {fallback[key][0]['source']}]:")
                    out.append(fallback[key][0]["content"])
        elif has_yaml:
            out.append("In scope: (not specified)")
            out.append("Out of scope: (not specified)")
        else:
            out.append("(not specified)")
        out.append("")

        # --- RECENT DECISIONS ---
        out.append("=== RECENT DECISIONS ===")
        if has_yaml:
            decisions = (raw.get("architecture", {}) or {}).get("decisions") or []
            if isinstance(decisions, list) and decisions:
                recent = list(reversed(decisions[-5:]))
                for d in recent:
                    if isinstance(d, dict):
                        date_s = d.get("date", "?")
                        dec_text = d.get("decision", "")
                        reason = d.get("reason", "")
                        out.append(f"  [{date_s}] {dec_text}")
                        if reason:
                            out.append(f"    Reason: {reason}")
                    else:
                        out.append(f"  - {d}")
            else:
                out.append("  (no decisions recorded yet — use add_decision() to log them)")
        else:
            out.append("  (requires trackpilot.yaml — run update_spec_from_readme() to create one)")
        out.append("")

        # --- SPEC WARNINGS ---
        out.append("=== SPEC WARNINGS ===")
        missing_areas: list[str] = [
            area
            for area, keys in KEY_AREAS.items()
            if not any(k in sections for k in keys)
        ]
        if missing_areas:
            for m in missing_areas:
                out.append(f"  [MISSING] {m}")
        else:
            out.append("  All key areas documented.")
        out.append("")

        # --- SESSION REMINDER ---
        out.append("=== SESSION REMINDER ===")
        proj_display = (
            ((raw.get("project", {}) or {}).get("name") if has_yaml else None)
            or registry_name
            or path.name
        )
        out.append(
            f"You are working on {proj_display}. "
            "Stay within the defined tech stack and scope. "
            "Check the spec before making architectural decisions."
        )

        # v0.9 — Spec intelligence snapshot
        if SPEC_INTEL_AVAILABLE:
            try:
                raw_for_intel = _load_raw_yaml(path)
                bd = _spec_intel.calculate_coverage_score(raw_for_intel, path)
                total_score = bd["total"]
                grade = (
                    "Excellent" if total_score >= 80
                    else "Good" if total_score >= 60
                    else "Needs Work" if total_score >= 40
                    else "Poor"
                )
                out.append("")
                out.append("## SPEC INTELLIGENCE (v0.9)")
                out.append(f"Coverage score: {total_score}/100 ({grade})")
                if bd.get("details", {}).get("required_missing"):
                    out.append(
                        "Required tech not yet found in code: "
                        + ", ".join(bd["details"]["required_missing"])
                    )
                if bd.get("details", {}).get("prohibited_present"):
                    out.append(
                        "ALERT — prohibited tech found in code: "
                        + ", ".join(bd["details"]["prohibited_present"])
                    )
                suggestions = _spec_intel.suggest_constraints_data(raw_for_intel, path)
                if suggestions:
                    out.append(
                        f"{len(suggestions)} unwritten constraint(s) detected — "
                        "run suggest_constraints() to see them."
                    )
            except Exception:
                pass

        return "\n".join(out)

    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("get_session_context(%s): %s", project, e, exc_info=True)
        return f"Error building session context: {e}"


# ---------------------------------------------------------------------------
# v0.4 — Template definitions
# ---------------------------------------------------------------------------

_SPEC_TEMPLATES: dict[str, str] = {
    "fastapi": '''\
# Generated by Optima v0.4 from fastapi template. Fill in the sections marked with comments.
project:
  name: ""  # Fill in your project name
  description: ""
  status: "planning"

goals:
  primary:
    - "Build a RESTful API"
  secondary: []

tech_stack:
  required:
    - "Python 3.11+"
    - "FastAPI"
    - "SQLAlchemy ORM"
    - "Pydantic v2"
    - "Alembic for migrations"
  prohibited:
    - "raw SQL — use ORM only"
    - "synchronous database calls in async routes"

architecture:
  pattern: "REST API"
  decisions: []
  constraints:
    - "All endpoints must have Pydantic request and response models"
    - "No business logic in route handlers — use service layer"
    - "All database operations through SQLAlchemy ORM"

features:
  in_scope: []
  out_of_scope:
    - "Frontend — API only"

api_contracts: []

conventions:
  naming:
    - "snake_case for all Python files and variables"
    - "PascalCase for Pydantic models and SQLAlchemy models"
    - "Prefix route files with the resource name (users.py, items.py)"
  file_structure:
    - "app/routers/ for route handlers"
    - "app/models/ for SQLAlchemy models"
    - "app/schemas/ for Pydantic schemas"
    - "app/services/ for business logic"
    - "app/core/ for config and dependencies"
  other: []

notes:
  - "Run alembic upgrade head before starting the server"
''',
    "react": '''\
# Generated by Optima v0.4 from react template. Fill in the sections marked with comments.
project:
  name: ""  # Fill in your project name
  description: ""
  status: "planning"

goals:
  primary:
    - "Build a responsive React UI"
  secondary: []

tech_stack:
  required:
    - "React 18+"
    - "TypeScript"
    - "Vite"
    - "Tailwind CSS"
  prohibited:
    - "class components — use functional components and hooks only"
    - "inline styles — use Tailwind classes"
    - "any — avoid TypeScript any type"

architecture:
  pattern: "Component-based SPA"
  decisions: []
  constraints:
    - "All components must be TypeScript"
    - "No prop drilling beyond 2 levels — use context or state manager"
    - "All API calls through a centralised api/ service layer"

features:
  in_scope: []
  out_of_scope:
    - "Backend — frontend only"
    - "Server-side rendering"

api_contracts: []

conventions:
  naming:
    - "PascalCase for React component files (UserCard.tsx)"
    - "camelCase for utility functions and hooks"
    - "use prefix for custom hooks (useAuth.ts, useProjects.ts)"
  file_structure:
    - "src/components/ for reusable components"
    - "src/pages/ for page-level components"
    - "src/hooks/ for custom hooks"
    - "src/api/ for API service functions"
    - "src/types/ for TypeScript type definitions"
  other: []

notes: []
''',
    "fullstack": '''\
# Generated by Optima v0.4 from fullstack template. Fill in the sections marked with comments.
project:
  name: ""  # Fill in your project name
  description: ""
  status: "planning"

goals:
  primary:
    - "Build a full-stack web application"
  secondary: []

tech_stack:
  required:
    - "Python 3.11+ with FastAPI"
    - "React 18+ with TypeScript"
    - "PostgreSQL"
    - "SQLAlchemy ORM"
    - "Vite"
    - "Tailwind CSS"
    - "Docker Compose for local dev"
  prohibited:
    - "raw SQL"
    - "class components in React"
    - "inline styles"
    - "any TypeScript type"

architecture:
  pattern: "REST API backend + SPA frontend"
  decisions: []
  constraints:
    - "Backend runs on port 8000, frontend on port 5173"
    - "All cross-origin requests handled via CORS middleware"
    - "No business logic in React components — API calls only"
    - "No ORM lazy loading — explicit joins only"

features:
  in_scope: []
  out_of_scope:
    - "Mobile app"
    - "Server-side rendering"

api_contracts: []

conventions:
  naming:
    - "snake_case for Python"
    - "PascalCase for React components"
    - "camelCase for JS/TS variables and functions"
  file_structure:
    - "backend/ for FastAPI application"
    - "frontend/ for React application"
    - "docker-compose.yml at project root"
  other:
    - "All timestamps in UTC at storage, convert to local at display"

notes: []
''',
    "cli": '''\
# Generated by Optima v0.4 from cli template. Fill in the sections marked with comments.
project:
  name: ""  # Fill in your project name
  description: ""
  status: "planning"

goals:
  primary:
    - "Build a command-line tool"
  secondary: []

tech_stack:
  required:
    - "Python 3.11+"
    - "Click or Typer for CLI interface"
    - "Rich for terminal output formatting"
  prohibited:
    - "print() for output — use Rich console"
    - "sys.argv directly — use Click/Typer"

architecture:
  pattern: "CLI application"
  decisions: []
  constraints:
    - "All commands must have --help documentation"
    - "Exit codes: 0 for success, 1 for user error, 2 for system error"
    - "No hardcoded paths — use platformdirs for config and data dirs"

features:
  in_scope: []
  out_of_scope:
    - "GUI"
    - "Web interface"

api_contracts: []

conventions:
  naming:
    - "kebab-case for CLI command names (my-tool do-thing)"
    - "snake_case for Python files and functions"
  file_structure:
    - "src/{package_name}/cli.py for Click/Typer app"
    - "src/{package_name}/core.py for business logic"
    - "tests/ for pytest tests"
  other: []

notes:
  - "Always test on Windows and macOS paths"
''',
    "mcp": '''\
# Generated by Optima v0.4 from mcp template. Fill in the sections marked with comments.
project:
  name: ""  # Fill in your project name
  description: ""
  status: "planning"

goals:
  primary:
    - "Build a Model Context Protocol server for Claude Code"
  secondary: []

tech_stack:
  required:
    - "Python 3.11+"
    - "fastmcp"
    - "stdio transport for Claude Code compatibility"
  prohibited:
    - "blocking I/O in tool handlers"
    - "unhandled exceptions — always return strings, never raise to MCP caller"
    - "subprocess calls without timeout"

architecture:
  pattern: "MCP server with tool handlers"
  decisions: []
  constraints:
    - "All tools must return plain text strings"
    - "All tools must handle errors gracefully and return error messages as strings"
    - "Server must use stdio transport"
    - "All file paths must use pathlib.Path"

features:
  in_scope: []
  out_of_scope:
    - "Web UI"
    - "REST API"

api_contracts: []

conventions:
  naming:
    - "snake_case for all tool function names"
    - "Descriptive docstrings on every tool — Claude Code reads these"
  file_structure:
    - "server.py for MCP server and tool definitions"
    - "requirements.txt for dependencies"
    - "install.bat for Windows setup"
    - "README.md with MCP config block"
  other: []

notes:
  - "Register in Claude Code via claude mcp add command"
  - "Test with: What tools do you have available?"
''',
}

_TEMPLATE_DESCRIPTIONS: dict[str, str] = {
    "fastapi":   "FastAPI backend — Python, SQLAlchemy ORM, Pydantic v2, Alembic",
    "react":     "React frontend — TypeScript, Vite, Tailwind CSS",
    "fullstack": "Full-stack web app — FastAPI + React + PostgreSQL + Docker Compose",
    "cli":       "Command-line tool — Python, Click/Typer, Rich",
    "mcp":       "MCP server — Python, fastmcp, stdio transport",
}


# ---------------------------------------------------------------------------
# MCP Tools — v0.4: Cross-project spec search
# ---------------------------------------------------------------------------

@mcp.tool()
def search_spec(keyword: str) -> str:
    """
    Search for a keyword across all registered projects' specs. Returns every
    match grouped by project, showing the section name and the matching line.
    Case-insensitive, partial-word match. Skips projects whose paths no longer
    exist on disk (logs a warning and continues).
    """
    try:
        registry = _load_registry()
        projects = registry.get("projects", {})

        if not projects:
            return "No projects registered. Use register_project() to add projects first."

        keyword_lower = keyword.lower()
        results: dict[str, list[tuple[str, str]]] = {}
        total_matches = 0

        for name, info in projects.items():
            p = Path(info.get("path", ""))
            if not p.exists():
                log.warning("search_spec: path not found for '%s': %s", name, p)
                continue
            try:
                spec = load_spec(p)
            except Exception as e:
                log.warning("search_spec: failed to load spec for '%s': %s", name, e)
                continue

            sections = spec.get("sections", {})
            matches: list[tuple[str, str]] = []

            for section_key, entries in sections.items():
                if section_key.startswith("_"):
                    continue
                for entry in entries:
                    for line in entry.get("content", "").splitlines():
                        if keyword_lower in line.lower():
                            truncated = line.strip()[:120]
                            if truncated:
                                matches.append((section_key, truncated))

            if matches:
                results[name] = matches
                total_matches += len(matches)

        if not results:
            return f"No matches found for '{keyword}' across {len(projects)} registered project(s)."

        lines = [f'Search results for "{keyword}" across {len(projects)} project(s):\n']
        for proj_name, matches in results.items():
            lines.append(f"PROJECT: {proj_name}")
            for section_key, line_text in matches:
                lines.append(f'  [{section_key}] "{line_text}"')
            lines.append("")
        lines.append(f"{total_matches} match(es) found across {len(results)} project(s).")
        return "\n".join(lines)

    except Exception as e:
        log.error("search_spec(%s): %s", keyword, e, exc_info=True)
        return f"Error searching specs: {e}"


# ---------------------------------------------------------------------------
# MCP Tools — v0.4: Spec template generator
# ---------------------------------------------------------------------------

@mcp.tool()
def create_spec_from_template(project: str, template: str) -> str:
    """
    Generate a trackpilot.yaml for a project using a built-in template for
    common project types. Refuses to overwrite an existing trackpilot.yaml.
    Available templates: fastapi, react, fullstack, cli, mcp (case-insensitive).
    project: registered name or full path.
    template: template name.
    """
    template_key = template.lower().strip()
    if template_key not in _SPEC_TEMPLATES:
        available = md_table(["Template", "Description"], [[n, d] for n, d in _TEMPLATE_DESCRIPTIONS.items()])
        return (
            f"Template '{template}' not recognised.\n\n"
            f"Available templates:\n\n{available}\n\n"
            "Example: create_spec_from_template('MyProject', 'fastapi')"
        )

    try:
        path, _ = _resolve_project(project)
    except ValueError as e:
        return str(e)

    if not path.exists():
        return f"Path does not exist: {path}"
    if not path.is_dir():
        return f"Path is not a directory: {path}"

    yaml_path = path / "trackpilot.yaml"
    if yaml_path.exists():
        return (
            f"trackpilot.yaml already exists at {yaml_path}.\n"
            "Use update_section() to modify it or delete it manually to regenerate."
        )

    try:
        _cl_write(yaml_path, _SPEC_TEMPLATES[template_key], "create_spec_from_template")
    except OSError as e:
        return f"Error writing {yaml_path}: {e}"

    cache_invalidate(path)
    log.info("create_spec_from_template: wrote '%s' template to %s", template_key, yaml_path)

    fields_to_fill = ["project.name", "project.description", "features.in_scope", "api_contracts"]
    result = [
        f"Created trackpilot.yaml at: {yaml_path}",
        f"Template used: {template_key}",
        "",
        "Fields to fill in:",
    ]
    for field in fields_to_fill:
        result.append(f"  [ ] {field}")
    result.append(f"\nRun get_spec('{project}') to verify the generated spec.")
    return "\n".join(result)


# ---------------------------------------------------------------------------
# v0.4 — Export helpers (not MCP tools — called by export_spec)
# ---------------------------------------------------------------------------

def _export_markdown(path: Path, proj_name: str, raw: dict, spec: dict, export_date: str) -> str:
    sections = spec.get("sections", {})
    has_yaml = bool(raw)
    out: list[str] = []

    # First line marks the file as Optima's output so spec discovery never reads it back.
    out.append(EXPORT_MARKER)
    out.append(f"# {proj_name} — Spec")
    out.append("")
    out.append(f"> Generated by Optima v{SERVER_VERSION} on {export_date}")
    out.append("")

    toc_headings = ["Goals", "Tech Stack", "Architecture", "Scope", "API Contracts", "Conventions", "Notes"]
    out.append("## Table of Contents")
    out.append("")
    for heading in toc_headings:
        anchor = heading.lower().replace(" ", "-")
        out.append(f"- [{heading}](#{anchor})")
    out.append("")
    out.append("---")
    out.append("")

    def _bullets(items: list) -> None:
        for item in items:
            out.append(f"- {item}")
        out.append("")

    # Goals
    out.append("## Goals")
    out.append("")
    if has_yaml:
        g = raw.get("goals", {}) or {}
        if g.get("primary"):
            out.append("### Primary")
            _bullets(g["primary"])
        if g.get("secondary"):
            out.append("### Secondary")
            _bullets(g["secondary"])
        if not g.get("primary") and not g.get("secondary"):
            out.append("_(not specified)_")
            out.append("")
    elif "goals" in sections:
        for e in sections["goals"]:
            out.append(e["content"])
            out.append("")
    else:
        out.append("_(not specified)_")
        out.append("")

    # Tech Stack
    out.append("## Tech Stack")
    out.append("")
    if has_yaml:
        t = raw.get("tech_stack", {}) or {}
        if t.get("required"):
            out.append("**Required:**")
            _bullets(t["required"])
        if t.get("prohibited"):
            out.append("**Prohibited:**")
            _bullets(t["prohibited"])
        if not t.get("required") and not t.get("prohibited"):
            out.append("_(not specified)_")
            out.append("")
    elif "tech_stack" in sections:
        for e in sections["tech_stack"]:
            out.append(e["content"])
            out.append("")
    else:
        out.append("_(not specified)_")
        out.append("")

    # Architecture
    out.append("## Architecture")
    out.append("")
    if has_yaml:
        arch = raw.get("architecture", {}) or {}
        if arch.get("pattern"):
            out.append(f"**Pattern:** {arch['pattern']}")
            out.append("")
        if arch.get("constraints"):
            out.append("**Constraints:**")
            _bullets(arch["constraints"])
        if arch.get("decisions"):
            out.append("**Decisions:**")
            out.append("")
            out.append("| Decision | Reason | Date | Made By |")
            out.append("|----------|--------|------|---------|")
            for d in arch["decisions"]:
                if isinstance(d, dict):
                    dec = str(d.get("decision", "")).replace("|", "\\|")
                    rsn = str(d.get("reason", "")).replace("|", "\\|")
                    dt  = str(d.get("date", "")).replace("|", "\\|")
                    mb  = str(d.get("made_by", "")).replace("|", "\\|")
                    out.append(f"| {dec} | {rsn} | {dt} | {mb} |")
                else:
                    safe = str(d).replace("|", "\\|")
                    out.append(f"| {safe} | | | |")
            out.append("")
        if not arch.get("pattern") and not arch.get("constraints") and not arch.get("decisions"):
            out.append("_(not specified)_")
            out.append("")
    elif "architecture" in sections:
        for e in sections["architecture"]:
            out.append(e["content"])
            out.append("")
    else:
        out.append("_(not specified)_")
        out.append("")

    # Scope
    out.append("## Scope")
    out.append("")
    if has_yaml:
        f = raw.get("features", {}) or {}
        if f.get("in_scope"):
            out.append("**In scope:**")
            _bullets(f["in_scope"])
        if f.get("out_of_scope"):
            out.append("**Out of scope:**")
            _bullets(f["out_of_scope"])
        if not f.get("in_scope") and not f.get("out_of_scope"):
            out.append("_(not specified)_")
            out.append("")
    elif "features" in sections or "out_of_scope" in sections:
        for key in ("features", "out_of_scope"):
            if key in sections:
                label = "In scope" if key == "features" else "Out of scope"
                out.append(f"**{label}:**")
                for e in sections[key]:
                    out.append(e["content"])
                out.append("")
    else:
        out.append("_(not specified)_")
        out.append("")

    # API Contracts
    out.append("## API Contracts")
    out.append("")
    if has_yaml:
        contracts = raw.get("api_contracts") or []
        if contracts:
            for c in contracts:
                out.append(f"- `{c}`")
            out.append("")
        else:
            out.append("_(not specified)_")
            out.append("")
    elif "api_contracts" in sections:
        for e in sections["api_contracts"]:
            out.append(e["content"])
            out.append("")
    else:
        out.append("_(not specified)_")
        out.append("")

    # Conventions
    out.append("## Conventions")
    out.append("")
    if has_yaml:
        cv = raw.get("conventions", {}) or {}
        if cv.get("naming"):
            out.append("**Naming:**")
            _bullets(cv["naming"])
        if cv.get("file_structure"):
            out.append("**File structure:**")
            _bullets(cv["file_structure"])
        if cv.get("other"):
            out.append("**Other:**")
            _bullets(cv["other"])
        if not cv.get("naming") and not cv.get("file_structure") and not cv.get("other"):
            out.append("_(not specified)_")
            out.append("")
    elif "conventions" in sections:
        for e in sections["conventions"]:
            out.append(e["content"])
            out.append("")
    else:
        out.append("_(not specified)_")
        out.append("")

    # Notes
    out.append("## Notes")
    out.append("")
    if has_yaml:
        notes = raw.get("notes") or []
        if isinstance(notes, list) and notes:
            _bullets(notes)
        elif isinstance(notes, str) and notes:
            out.append(notes)
            out.append("")
        else:
            out.append("_(none)_")
            out.append("")
    elif "notes" in sections:
        for e in sections["notes"]:
            out.append(e["content"])
            out.append("")
    else:
        out.append("_(none)_")
        out.append("")

    content = "\n".join(out)
    out_path = path / f"{proj_name}_spec.md"
    try:
        _cl_write(out_path, content, "export_spec")
    except OSError as e:
        return f"Error writing {out_path}: {e}"

    size_kb = out_path.stat().st_size / 1024
    log.info("export_spec: wrote markdown to %s (%.1f KB)", out_path, size_kb)
    return f"Exported markdown spec to: {out_path}\nSize: {size_kb:.1f} KB"


def _export_claudemd(path: Path, proj_name: str, raw: dict, spec: dict, export_date: str) -> str:
    sections = spec.get("sections", {})
    has_yaml = bool(raw)
    out_path = path / "CLAUDE.md"

    backup_path: Path | None = None
    if out_path.exists():
        safe_name = re.sub(r"[^\w\-]", "_", proj_name)
        ts = datetime.now().strftime("%Y%m%d_%H%M%S")
        backup_path = path / f"{safe_name}CLAUDE_backup{ts}.md"
        try:
            _cl_write(backup_path, out_path.read_bytes(), "export_spec")
        except OSError as e:
            return f"Error backing up existing CLAUDE.md: {e}"

    out: list[str] = []

    if has_yaml:
        proj = raw.get("project", {}) or {}
        desc = proj.get("description", "")
        status = proj.get("status", "unknown")
        primary_goals = (raw.get("goals", {}) or {}).get("primary") or []
        summary = f"{proj_name} is a {status} project."
        if desc:
            summary += f" {desc}"
        if primary_goals:
            summary += f" Primary goal: {primary_goals[0]}."
        out.append(summary)
    elif "project" in sections:
        out.append(sections["project"][0]["content"])
    else:
        out.append(f"{proj_name} — generated by Optima v{SERVER_VERSION} on {export_date}.")
    out.append("")
    out.append(f"_Generated by Optima v{SERVER_VERSION} on {export_date}_")
    out.append("")
    out.append("---")
    out.append("")

    # Tech Stack
    out.append("## Tech Stack")
    out.append("")
    if has_yaml:
        t = raw.get("tech_stack", {}) or {}
        required = t.get("required") or []
        prohibited = t.get("prohibited") or []
        if required:
            out.append("**Required:**")
            for item in required:
                out.append(f"- {item}")
            out.append("")
        if prohibited:
            out.append("**Prohibited:**")
            for item in prohibited:
                out.append(f"- {item}")
            out.append("")
        if not required and not prohibited:
            out.append("_(not specified)_")
            out.append("")
    elif "tech_stack" in sections:
        for e in sections["tech_stack"]:
            out.append(e["content"])
            out.append("")
    else:
        out.append("_(not specified)_")
        out.append("")

    # Rules
    out.append("## Rules")
    out.append("")
    rule_num = 1
    if has_yaml:
        arch = raw.get("architecture", {}) or {}
        prohibited = (raw.get("tech_stack", {}) or {}).get("prohibited") or []
        constraints = arch.get("constraints") or []
        cv = raw.get("conventions", {}) or {}
        naming = cv.get("naming") or []
        other_cv = cv.get("other") or []
        all_rules = (
            [f"PROHIBITED: {p}" for p in prohibited]
            + [f"CONSTRAINT: {c}" for c in constraints]
            + [f"CONVENTION: {n}" for n in naming]
            + [f"CONVENTION: {o}" for o in other_cv]
        )
        if all_rules:
            for rule in all_rules:
                out.append(f"{rule_num}. {rule}")
                rule_num += 1
        else:
            out.append("_(no rules defined)_")
    elif "constraints" in sections or "conventions" in sections:
        wrote_any = False
        for key in ("constraints", "conventions"):
            if key in sections:
                for e in sections[key]:
                    for line in e["content"].splitlines():
                        stripped = line.strip()
                        if stripped:
                            out.append(f"{rule_num}. {stripped}")
                            rule_num += 1
                            wrote_any = True
        if not wrote_any:
            out.append("_(no rules defined)_")
    else:
        out.append("_(no rules defined)_")
    out.append("")

    # Architecture
    out.append("## Architecture")
    out.append("")
    if has_yaml:
        arch = raw.get("architecture", {}) or {}
        pattern = arch.get("pattern", "")
        decisions = arch.get("decisions") or []
        if pattern:
            out.append(f"**Pattern:** {pattern}")
            out.append("")
        if decisions:
            out.append("**Key decisions:**")
            for d in decisions:
                if isinstance(d, dict):
                    dec = d.get("decision", "")
                    rsn = d.get("reason", "")
                    dt = d.get("date", "")
                    line = f"- [{dt}] {dec}"
                    if rsn:
                        line += f" — {rsn}"
                    out.append(line)
                else:
                    out.append(f"- {d}")
            out.append("")
        if not pattern and not decisions:
            out.append("_(not specified)_")
            out.append("")
    elif "architecture" in sections:
        for e in sections["architecture"]:
            out.append(e["content"])
            out.append("")
    else:
        out.append("_(not specified)_")
        out.append("")

    # Scope
    out.append("## Scope")
    out.append("")
    if has_yaml:
        f = raw.get("features", {}) or {}
        in_scope = f.get("in_scope") or []
        out_of_scope = f.get("out_of_scope") or []
        if in_scope:
            out.append("**In scope:**")
            for item in in_scope:
                out.append(f"- {item}")
            out.append("")
        if out_of_scope:
            out.append("**Out of scope:**")
            for item in out_of_scope:
                out.append(f"- {item}")
            out.append("")
        if not in_scope and not out_of_scope:
            out.append("_(not specified)_")
            out.append("")
    elif "features" in sections or "out_of_scope" in sections:
        for key in ("features", "out_of_scope"):
            if key in sections:
                label = "In scope" if key == "features" else "Out of scope"
                out.append(f"**{label}:**")
                for e in sections[key]:
                    out.append(e["content"])
                out.append("")
    else:
        out.append("_(not specified)_")
        out.append("")

    # Notes
    out.append("## Notes")
    out.append("")
    if has_yaml:
        notes = raw.get("notes") or []
        if isinstance(notes, list) and notes:
            for n in notes:
                out.append(f"- {n}")
            out.append("")
        elif isinstance(notes, str) and notes:
            out.append(notes)
            out.append("")
        else:
            out.append("_(none)_")
            out.append("")
    elif "notes" in sections:
        for e in sections["notes"]:
            out.append(e["content"])
            out.append("")
    else:
        out.append("_(none)_")
        out.append("")

    content = "\n".join(out)
    try:
        _cl_write(out_path, content, "export_spec")
    except OSError as e:
        return f"Error writing CLAUDE.md: {e}"

    cache_invalidate(path)
    size_kb = out_path.stat().st_size / 1024
    log.info("export_spec: wrote CLAUDE.md to %s (%.1f KB)", out_path, size_kb)

    result_lines = [f"Exported CLAUDE.md to: {out_path}", f"Size: {size_kb:.1f} KB"]
    if backup_path:
        result_lines.append(f"Previous CLAUDE.md backed up to: {backup_path}")
    return "\n".join(result_lines)


def _export_pdf(path: Path, proj_name: str, raw: dict, spec: dict, export_date: str) -> str:
    try:
        from reportlab.lib.pagesizes import A4
        from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
        from reportlab.lib.units import cm
        from reportlab.lib import colors
        from reportlab.platypus import (
            SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak,
        )
    except ImportError:
        return (
            "reportlab is not installed.\n"
            "Run: venv\\Scripts\\pip install reportlab\n"
            "Or re-run install.bat to install all dependencies."
        )

    out_path = path / f"{proj_name}_spec.pdf"
    sections = spec.get("sections", {})
    has_yaml = bool(raw)

    try:
        doc = SimpleDocTemplate(
            str(out_path),
            pagesize=A4,
            rightMargin=2 * cm,
            leftMargin=2 * cm,
            topMargin=2 * cm,
            bottomMargin=2 * cm,
        )
        styles = getSampleStyleSheet()

        title_style = ParagraphStyle(
            "OptimaTitle", parent=styles["Title"], fontSize=28, spaceAfter=10,
        )
        h1_style = ParagraphStyle(
            "OptimaH1", parent=styles["Heading1"], fontSize=16,
            spaceBefore=16, spaceAfter=8, textColor=colors.HexColor("#1a1a2e"),
        )
        h2_style = ParagraphStyle(
            "OptimaH2", parent=styles["Heading2"], fontSize=12,
            spaceBefore=8, spaceAfter=4,
        )
        body_style = styles["Normal"]
        bullet_style = ParagraphStyle(
            "OptimaBullet", parent=styles["Normal"], leftIndent=16, spaceAfter=2,
        )
        cell_style = ParagraphStyle(
            "OptimaCell", parent=styles["Normal"], fontSize=8, leading=10,
        )
        meta_style = ParagraphStyle(
            "OptimaMeta", parent=styles["Normal"],
            fontSize=9, textColor=colors.grey, spaceAfter=4,
        )

        def _safe(text: str) -> str:
            return str(text).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

        story: list = []

        story.append(Spacer(1, 3 * cm))
        story.append(Paragraph(_safe(proj_name), title_style))
        story.append(Paragraph("Project Specification", h1_style))
        story.append(Spacer(1, 0.5 * cm))
        if has_yaml:
            proj = raw.get("project", {}) or {}
            if proj.get("description"):
                story.append(Paragraph(_safe(proj["description"]), body_style))
                story.append(Spacer(1, 0.2 * cm))
            if proj.get("status"):
                story.append(Paragraph(f"Status: {_safe(proj['status'])}", meta_style))
        story.append(Paragraph(f"Exported: {export_date}", meta_style))
        story.append(Paragraph(f"Generated by Optima v{SERVER_VERSION}", meta_style))
        story.append(PageBreak())

        def _pdf_bullets(items: list) -> None:
            for item in items:
                story.append(Paragraph(f"• {_safe(str(item))}", bullet_style))
            story.append(Spacer(1, 0.2 * cm))

        # Goals
        story.append(Paragraph("Goals", h1_style))
        if has_yaml:
            g = raw.get("goals", {}) or {}
            if g.get("primary"):
                story.append(Paragraph("Primary", h2_style))
                _pdf_bullets(g["primary"])
            if g.get("secondary"):
                story.append(Paragraph("Secondary", h2_style))
                _pdf_bullets(g["secondary"])
            if not g.get("primary") and not g.get("secondary"):
                story.append(Paragraph("_(not specified)_", meta_style))
        elif "goals" in sections:
            for e in sections["goals"]:
                story.append(Paragraph(_safe(e["content"]), body_style))
        else:
            story.append(Paragraph("_(not specified)_", meta_style))
        story.append(Spacer(1, 0.3 * cm))

        # Tech Stack
        story.append(Paragraph("Tech Stack", h1_style))
        if has_yaml:
            t = raw.get("tech_stack", {}) or {}
            if t.get("required"):
                story.append(Paragraph("Required", h2_style))
                _pdf_bullets(t["required"])
            if t.get("prohibited"):
                story.append(Paragraph("Prohibited", h2_style))
                _pdf_bullets(t["prohibited"])
            if not t.get("required") and not t.get("prohibited"):
                story.append(Paragraph("_(not specified)_", meta_style))
        elif "tech_stack" in sections:
            for e in sections["tech_stack"]:
                story.append(Paragraph(_safe(e["content"]), body_style))
        else:
            story.append(Paragraph("_(not specified)_", meta_style))
        story.append(Spacer(1, 0.3 * cm))

        # Architecture
        story.append(Paragraph("Architecture", h1_style))
        if has_yaml:
            arch = raw.get("architecture", {}) or {}
            if arch.get("pattern"):
                story.append(Paragraph(f"Pattern: {_safe(arch['pattern'])}", body_style))
                story.append(Spacer(1, 0.2 * cm))
            if arch.get("constraints"):
                story.append(Paragraph("Constraints", h2_style))
                _pdf_bullets(arch["constraints"])
            if arch.get("decisions"):
                story.append(Paragraph("Decisions", h2_style))
                tbl_data: list = [[
                    Paragraph("Decision", cell_style),
                    Paragraph("Reason", cell_style),
                    Paragraph("Date", cell_style),
                    Paragraph("Made By", cell_style),
                ]]
                for d in arch["decisions"]:
                    if isinstance(d, dict):
                        tbl_data.append([
                            Paragraph(_safe(d.get("decision", "")), cell_style),
                            Paragraph(_safe(d.get("reason", "")), cell_style),
                            Paragraph(_safe(d.get("date", "")), cell_style),
                            Paragraph(_safe(d.get("made_by", "")), cell_style),
                        ])
                    else:
                        tbl_data.append([
                            Paragraph(_safe(str(d)), cell_style),
                            Paragraph("", cell_style),
                            Paragraph("", cell_style),
                            Paragraph("", cell_style),
                        ])
                tbl = Table(tbl_data, colWidths=[5 * cm, 6 * cm, 2.5 * cm, 3 * cm])
                tbl.setStyle(TableStyle([
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1a1a2e")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("FONTSIZE", (0, 0), (-1, -1), 8),
                    ("GRID", (0, 0), (-1, -1), 0.5, colors.grey),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f5f5f5")]),
                ]))
                story.append(tbl)
                story.append(Spacer(1, 0.2 * cm))
            if not arch.get("pattern") and not arch.get("constraints") and not arch.get("decisions"):
                story.append(Paragraph("_(not specified)_", meta_style))
        elif "architecture" in sections:
            for e in sections["architecture"]:
                story.append(Paragraph(_safe(e["content"]), body_style))
        else:
            story.append(Paragraph("_(not specified)_", meta_style))
        story.append(Spacer(1, 0.3 * cm))

        # Scope
        story.append(Paragraph("Scope", h1_style))
        if has_yaml:
            f = raw.get("features", {}) or {}
            if f.get("in_scope"):
                story.append(Paragraph("In Scope", h2_style))
                _pdf_bullets(f["in_scope"])
            if f.get("out_of_scope"):
                story.append(Paragraph("Out of Scope", h2_style))
                _pdf_bullets(f["out_of_scope"])
            if not f.get("in_scope") and not f.get("out_of_scope"):
                story.append(Paragraph("_(not specified)_", meta_style))
        elif "features" in sections or "out_of_scope" in sections:
            for key in ("features", "out_of_scope"):
                if key in sections:
                    label = "In Scope" if key == "features" else "Out of Scope"
                    story.append(Paragraph(label, h2_style))
                    for e in sections[key]:
                        story.append(Paragraph(_safe(e["content"]), body_style))
        else:
            story.append(Paragraph("_(not specified)_", meta_style))
        story.append(Spacer(1, 0.3 * cm))

        # API Contracts
        story.append(Paragraph("API Contracts", h1_style))
        if has_yaml:
            contracts = raw.get("api_contracts") or []
            if contracts:
                _pdf_bullets(contracts)
            else:
                story.append(Paragraph("_(not specified)_", meta_style))
        elif "api_contracts" in sections:
            for e in sections["api_contracts"]:
                story.append(Paragraph(_safe(e["content"]), body_style))
        else:
            story.append(Paragraph("_(not specified)_", meta_style))
        story.append(Spacer(1, 0.3 * cm))

        # Conventions
        story.append(Paragraph("Conventions", h1_style))
        if has_yaml:
            cv = raw.get("conventions", {}) or {}
            if cv.get("naming"):
                story.append(Paragraph("Naming", h2_style))
                _pdf_bullets(cv["naming"])
            if cv.get("file_structure"):
                story.append(Paragraph("File Structure", h2_style))
                _pdf_bullets(cv["file_structure"])
            if cv.get("other"):
                story.append(Paragraph("Other", h2_style))
                _pdf_bullets(cv["other"])
            if not cv.get("naming") and not cv.get("file_structure") and not cv.get("other"):
                story.append(Paragraph("_(not specified)_", meta_style))
        elif "conventions" in sections:
            for e in sections["conventions"]:
                story.append(Paragraph(_safe(e["content"]), body_style))
        else:
            story.append(Paragraph("_(not specified)_", meta_style))
        story.append(Spacer(1, 0.3 * cm))

        # Notes
        story.append(Paragraph("Notes", h1_style))
        if has_yaml:
            notes = raw.get("notes") or []
            if isinstance(notes, list) and notes:
                _pdf_bullets(notes)
            elif isinstance(notes, str) and notes:
                story.append(Paragraph(_safe(notes), body_style))
            else:
                story.append(Paragraph("_(none)_", meta_style))
        elif "notes" in sections:
            for e in sections["notes"]:
                story.append(Paragraph(_safe(e["content"]), body_style))
        else:
            story.append(Paragraph("_(none)_", meta_style))

        doc.build(story)

    except Exception as e:
        log.error("_export_pdf(%s): %s", proj_name, e, exc_info=True)
        return f"Error generating PDF: {e}"

    size_kb = out_path.stat().st_size / 1024
    log.info("export_spec: wrote PDF to %s (%.1f KB)", out_path, size_kb)
    return f"Exported PDF spec to: {out_path}\nSize: {size_kb:.1f} KB"


# ---------------------------------------------------------------------------
# MCP Tools — v0.4: Spec export
# ---------------------------------------------------------------------------

@mcp.tool()
def export_spec(project: str, format: str = "markdown") -> str:
    """
    Export the full project spec as a formatted file.
    format: 'markdown' (default), 'claudemd', or 'pdf'.
    Markdown  → {project_name}_spec.md saved to project root.
    CLAUDE.md → CLAUDE.md saved to project root (existing file backed up first).
    PDF       → {project_name}_spec.pdf saved to project root (requires reportlab).
    project: registered name or full path.
    """
    fmt = format.lower().strip()
    if fmt not in ("markdown", "claudemd", "pdf"):
        return (
            f"Unknown format '{format}'.\n"
            "Available formats: markdown, claudemd, pdf\n"
            "Example: export_spec('MyProject', 'markdown')"
        )

    try:
        path, registry_name = _resolve_project(project)
    except ValueError as e:
        return str(e)

    if not path.exists():
        return f"Path does not exist: {path}"
    if not path.is_dir():
        return f"Path is not a directory: {path}"

    try:
        raw = _load_raw_yaml(path)
        spec = load_spec(path)
    except Exception as e:
        log.error("export_spec(%s): failed to load spec: %s", project, e, exc_info=True)
        return f"Error loading spec for '{project}': {e}"

    proj_name = (
        (raw.get("project", {}) or {}).get("name")
        or registry_name
        or path.name
    )
    export_date = datetime.now().strftime("%Y-%m-%d")
    log.info("export_spec: exporting '%s' as %s", proj_name, fmt)

    if fmt == "markdown":
        return _export_markdown(path, proj_name, raw, spec, export_date)
    if fmt == "claudemd":
        return _export_claudemd(path, proj_name, raw, spec, export_date)
    return _export_pdf(path, proj_name, raw, spec, export_date)


# ---------------------------------------------------------------------------
# MCP Tools — v0.5: AI drift detection
# ---------------------------------------------------------------------------

_GROQ_KEY_MISSING = (
    "AI Drift Detection requires a free Groq API key. "
    "Add one anytime by running the dashboard and visiting Settings, "
    "or get a key at console.groq.com and add it to GROQ_API_KEY in your .env file."
)


@mcp.tool()
def detect_drift(project: str, commits: int = 1) -> str:
    """
    Run AI drift detection on the most recent N commits of a project.
    Uses the Groq API (model from GROQ_MODEL, default openai/gpt-oss-120b) to check
    whether code changes comply with the project spec. Requires GROQ_API_KEY in the
    Optima .env file.
    project: registered name or full path.
    commits: number of recent commits to analyse (default 1).
    """
    try:
        path, registry_name = _resolve_project(project)
        if not path.exists():
            return f"Path does not exist: {path}"

        if not os.environ.get("GROQ_API_KEY"):
            return _GROQ_KEY_MISSING

        if not DRIFT_ENGINE_AVAILABLE or _drift_engine is None:
            return "Drift engine not available. Ensure drift_engine.py is in the Optima directory."

        proj_name = registry_name or path.name

        try:
            commit_list, diff_text = _drift_engine.get_diff_text(path, commits)
        except Exception as e:
            log.error("detect_drift: get_diff_text failed: %s", e, exc_info=True)
            return f"Error reading git history: {e}"

        if not commit_list:
            return f"No commits found in {path}. Is this a git repository with commits?"

        try:
            spec = load_spec(path)
            spec_text = format_spec_as_text(spec, path)
        except Exception as e:
            log.error("detect_drift: load_spec failed: %s", e, exc_info=True)
            return f"Error loading spec: {e}"

        try:
            analysis = _drift_engine.analyze_drift(diff_text, spec_text, proj_name)
        except Exception as e:
            from groq_client import GroqCallError
            if isinstance(e, GroqCallError):
                log.error("detect_drift: Groq call failed: %s", e)
                return f"AI drift detection failed: {e}"
            log.error("detect_drift: analyze_drift failed: %s", e, exc_info=True)
            return f"Error during AI analysis: {e}"

        commit_info = commit_list[0]
        try:
            _drift_engine.save_drift_event(proj_name, commit_info, analysis)
        except Exception as e:
            log.error("detect_drift: save_drift_event failed: %s", e)

        now_str = datetime.now().strftime("%Y-%m-%d %H:%M")
        short_hash = commit_info.get("short_hash", "unknown")
        commit_msg = commit_info.get("message", "unknown")
        if "\n" in commit_msg:
            commit_msg = commit_msg.splitlines()[0]
        if len(commit_msg) > 60:
            commit_msg = commit_msg[:57] + "..."

        out: list[str] = [
            f"=== Drift Detection Report — {proj_name} ===",
            f'Commit: {short_hash} — "{commit_msg}"',
            f"Analysed: {now_str}",
            "",
        ]

        violations = analysis.get("violations", [])
        severity = analysis.get("severity", "none").upper()
        has_drift = analysis.get("has_drift", False)

        if has_drift and violations:
            sev_icon = "🔴" if severity == "CRITICAL" else "⚠"
            out.append(f"Status: {sev_icon} {severity} — {len(violations)} violation(s) found")
            out.append("")
            out.append("VIOLATIONS:")
            for i, v in enumerate(violations, 1):
                v_sev = v.get("severity", "info").upper()
                rule = v.get("rule", "")
                evidence = v.get("evidence", "")
                suggestion = v.get("suggestion", "")
                out.append(f'{i}. [{v_sev}] {rule}')
                if rule:
                    out.append(f'   Rule:     "{rule}"')
                if evidence:
                    out.append(f"   Evidence: {evidence}")
                if suggestion:
                    out.append(f"   Fix:      {suggestion}")
                out.append("")
            out.append(f"SUMMARY: {analysis.get('summary', '')}")
        else:
            out.append("Status: ✓ CLEAN — No spec violations detected.")
            out.append(f"SUMMARY: {analysis.get('summary', 'All changes comply with the project spec.')}")

        return "\n".join(out)

    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("detect_drift(%s): %s", project, e, exc_info=True)
        return f"Error running drift detection: {e}"


@mcp.tool()
def get_drift_history(project: str, limit: int = 10) -> str:
    """
    Return the drift event log for a project, most recent first.
    Shows severity, violation count, resolved status, and commit message for each event.
    project: registered name or full path.
    limit: maximum number of events to return (default 10).
    """
    try:
        _, registry_name = _resolve_project(project)
        proj_name = registry_name or Path(project).name if any(
            c in project for c in ("/", "\\", ":")
        ) else project

        if not DRIFT_ENGINE_AVAILABLE or _drift_engine is None:
            return "Drift engine not available. Ensure drift_engine.py is in the Optima directory."

        events = _drift_engine.get_project_drift_events(proj_name, limit)

        if not events:
            return (
                f"No drift events recorded for {proj_name} yet.\n"
                f'Run detect_drift() after your next commit, or: optima: detect drift in {proj_name}'
            )

        out: list[str] = [f"=== Drift History — {proj_name} (last {len(events)} events) ===", ""]
        rows: list[list[str]] = []

        for e in events:
            ts = e.get("timestamp", "")
            try:
                dt_str = datetime.fromisoformat(ts).strftime("%Y-%m-%d %H:%M")
            except Exception:
                dt_str = ts[:16]

            short_hash = e.get("commit_hash", "?")
            sev = e.get("severity", "none").upper()
            violation_count = len(e.get("violations", []))
            resolved = e.get("resolved", False)
            summary = e.get("summary", "")
            commit_msg = e.get("commit_message", "")
            if "\n" in commit_msg:
                commit_msg = commit_msg.splitlines()[0]
            if len(commit_msg) > 60:
                commit_msg = commit_msg[:57] + "..."

            if sev == "CRITICAL":
                sev_icon = "🔴"
                sev_display = "CRITICAL"
            elif sev == "NONE":
                sev_icon = "✓"
                sev_display = "CLEAN"
            elif sev == "INFO":
                sev_icon = "ℹ"
                sev_display = "INFO"
            else:
                sev_icon = "⚠"
                sev_display = sev

            viol_str = f"{violation_count} violation{'s' if violation_count != 1 else ''}"
            if sev == "NONE":
                resolved_str = "—"
            else:
                resolved_str = "RESOLVED" if resolved else "UNRESOLVED"

            to_resolve = ""
            if not resolved and sev not in ("NONE",):
                event_id = e.get("id", "")
                to_resolve = f"optima: resolve drift for {proj_name} {event_id}"
            rows.append([
                dt_str, short_hash, f"{sev_icon} {sev_display}", viol_str, resolved_str,
                f'"{commit_msg}"', summary, to_resolve,
            ])

        out.append(md_table(
            ["Date", "Commit", "Severity", "Violations", "Status", "Commit message", "Summary", "To resolve"],
            rows,
        ))
        out.append("")
        return "\n".join(out)

    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("get_drift_history(%s): %s", project, e, exc_info=True)
        return f"Error reading drift history: {e}"


@mcp.tool()
def mark_drift_resolved(project: str, event_id: str = "", note: str = "") -> str:
    """
    Mark a specific drift event as resolved in the drift log.
    event_id: the drift event ID (8-char) or commit hash (7-char). Leave empty to list
              all unresolved events for the project so you can pick the right one.
    note: optional resolution note (e.g. 'Fixed in next commit').
    project: registered name or full path.
    """
    try:
        _, registry_name = _resolve_project(project)
        proj_name = registry_name or Path(project).name if any(
            c in project for c in ("/", "\\", ":")
        ) else project

        if not DRIFT_ENGINE_AVAILABLE or _drift_engine is None:
            return "Drift engine not available. Ensure drift_engine.py is in the Optima directory."

        if not event_id.strip():
            # List unresolved events
            events = _drift_engine.get_project_drift_events(proj_name, 20)
            unresolved = [e for e in events if not e.get("resolved", False) and e.get("severity", "none") != "none"]
            if not unresolved:
                return f"No unresolved drift events found for {proj_name}."
            out = [f"Unresolved drift events for {proj_name}:", ""]
            for e in unresolved:
                ts = e.get("timestamp", "")[:16]
                eid = e.get("id", "?")
                ch = e.get("commit_hash", "?")
                sev = e.get("severity", "?").upper()
                summary = e.get("summary", "")
                out.append(f"  ID: {eid}  |  {ts}  |  commit {ch}  |  {sev}")
                if summary:
                    out.append(f"    {summary}")
                out.append(f'    → optima: resolve drift for {proj_name} {eid}')
                out.append("")
            return "\n".join(out)

        success, matched_event = _drift_engine.mark_event_resolved(event_id.strip(), proj_name, note)

        if not success:
            return (
                f"No drift event found for project '{proj_name}' matching ID or commit hash '{event_id}'.\n"
                f"Run get_drift_history('{proj_name}') to see available event IDs."
            )

        eid = matched_event.get("id", "?")
        ch = matched_event.get("commit_hash", "?")
        commit_msg = matched_event.get("commit_message", "")
        if "\n" in commit_msg:
            commit_msg = commit_msg.splitlines()[0]
        if len(commit_msg) > 60:
            commit_msg = commit_msg[:57] + "..."
        sev = matched_event.get("severity", "?").upper()

        result = [
            f"Drift event resolved for {proj_name}:",
            f"  Event ID:  {eid}",
            f"  Commit:    {ch} — \"{commit_msg}\"",
            f"  Severity:  {sev}",
        ]
        if note:
            result.append(f"  Note:      {note}")
        result.append(f"\nDrift log updated at: {_drift_engine.DRIFT_LOG_FILE}")
        return "\n".join(result)

    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("mark_drift_resolved(%s, %s): %s", project, event_id, e, exc_info=True)
        return f"Error resolving drift event: {e}"


@mcp.tool()
def install_drift_hook(project: str) -> str:
    """
    Install a git post-commit hook in the project that automatically runs drift
    detection after every commit. Writes .git/hooks/post-commit (no extension).
    project: registered name or full path.
    """
    try:
        path, registry_name = _resolve_project(project)
        if not path.exists():
            return f"Path does not exist: {path}"
        if not path.is_dir():
            return f"Path is not a directory: {path}"

        hooks_dir = path / ".git" / "hooks"
        if not hooks_dir.exists():
            return (
                f"No .git/hooks directory found at {path}.\n"
                "Is this a git repository? Run 'git init' first."
            )

        optima_dir_unix = str(Path(__file__).parent).replace("\\", "/")
        project_path_unix = str(path).replace("\\", "/")

        python_unix = str(sys.executable).replace("\\", "/")
        hook_content = (
            "#!/bin/sh\n"
            f'"{python_unix}" "{optima_dir_unix}/run_drift_check.py" "{project_path_unix}"\n'
        )

        hook_path = hooks_dir / "post-commit"

        existing_content = ""
        if hook_path.exists():
            try:
                existing_content = hook_path.read_text(encoding="utf-8")
            except OSError:
                pass

        if "run_drift_check.py" in existing_content:
            return (
                f"Drift hook already installed at: {hook_path}\n"
                "It will run automatically after every git commit."
            )

        try:
            hook_path.write_text(hook_content, encoding="utf-8")
        except OSError as e:
            return f"Error writing hook file: {e}"

        # Make executable on Unix-like systems
        try:
            import stat
            current_mode = hook_path.stat().st_mode
            hook_path.chmod(current_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
        except Exception:
            pass  # Not critical on Windows

        proj_name = registry_name or path.name
        return "\n".join([
            f"Post-commit hook installed for {proj_name}.",
            f"Hook file: {hook_path}",
            f"Script:    {Path(__file__).parent / 'run_drift_check.py'}",
            "",
            "The hook runs automatically after every 'git commit'.",
            "It will print a drift summary to the terminal.",
            "Results are stored in the drift log and viewable with:",
            f"  optima: show drift history for {proj_name}",
            "",
            "To test it now: make a change, commit, and check the terminal output.",
            "To disable: delete or rename .git/hooks/post-commit",
        ])

    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("install_drift_hook(%s): %s", project, e, exc_info=True)
        return f"Error installing drift hook: {e}"


# ---------------------------------------------------------------------------
# MCP Tools — v0.7: Multi-agent config generation
# ---------------------------------------------------------------------------

@mcp.tool()
def sync_all_agents(project: str) -> str:
    """
    Generate (or regenerate) all four agent config files from the project spec:
      .cursorrules — for Cursor AI
      AGENTS.md    — for OpenAI Codex / generic agents
      CLAUDE.md    — for Claude Code
      .antigravity — JSON config for Antigravity
    Each existing file whose content changes is backed up to ~/.optima/backups first.
    Updates the registry with a last_agent_sync timestamp.
    project: registered name or full path.
    """
    if not AGENT_GEN_AVAILABLE or _agent_gen is None:
        return "agent_generator.py not found. Ensure it is in the Optima directory."
    try:
        path, registry_name = _resolve_project(project)
    except ValueError as e:
        return str(e)
    if not path.exists():
        return f"Path does not exist: {path}"
    if not path.is_dir():
        return f"Path is not a directory: {path}"

    spec = _load_raw_yaml(path)
    path_str = str(path)
    proj_name = registry_name or path.name
    report_lines: list[str] = [f"=== Agent Sync — {proj_name} ===", ""]

    for fname, gen_fn in [
        (".cursorrules", _agent_gen.generate_cursorrules),
        ("AGENTS.md", _agent_gen.generate_agents_md),
        ("CLAUDE.md", _agent_gen.generate_claude_md),
        (".antigravity", _agent_gen.generate_antigravity_config),
    ]:
        try:
            note = _write_agent_file(path / fname, gen_fn(spec, path_str), proj_name, "sync_all_agents")
            report_lines.append(f"  [✓] {fname}" + (f" ({note})" if note else ""))
        except Exception as e:
            report_lines.append(f"  [✗] {fname} — {e}")

    try:
        registry = _load_registry()
        for name, info in registry.get("projects", {}).items():
            if Path(info.get("path", "")).resolve() == path.resolve():
                info["last_agent_sync"] = datetime.now().isoformat()
                _save_registry(registry)
                break
    except Exception as e:
        log.error("sync_all_agents: registry update failed: %s", e)

    report_lines.append("")
    report_lines.append(f"Done. Re-run after spec changes with: optima: sync all agents for {proj_name}")
    log.info("sync_all_agents: completed for %s", proj_name)
    return "\n".join(report_lines)


@mcp.tool()
def sync_agent(project: str, agent: str) -> str:
    """
    Generate (or regenerate) a single agent config file from the project spec.
    agent: one of 'cursor' (.cursorrules), 'codex' (AGENTS.md), 'claude' (CLAUDE.md),
           or 'antigravity' (.antigravity).
    An existing file whose content changes is backed up to ~/.optima/backups first.
    project: registered name or full path.
    """
    if not AGENT_GEN_AVAILABLE or _agent_gen is None:
        return "agent_generator.py not found. Ensure it is in the Optima directory."

    agent_key = agent.lower().strip()
    _AGENT_MAP = {
        "cursor":      (".cursorrules", _agent_gen.generate_cursorrules),
        "codex":       ("AGENTS.md",    _agent_gen.generate_agents_md),
        "claude":      ("CLAUDE.md",    _agent_gen.generate_claude_md),
        "antigravity": (".antigravity", _agent_gen.generate_antigravity_config),
    }
    if agent_key not in _AGENT_MAP:
        return (
            f"Unknown agent '{agent}'.\n"
            "Valid options: cursor, codex, claude, antigravity\n"
            "Example: sync_agent('MyProject', 'cursor')"
        )
    fname, gen_fn = _AGENT_MAP[agent_key]

    try:
        path, registry_name = _resolve_project(project)
    except ValueError as e:
        return str(e)
    if not path.exists():
        return f"Path does not exist: {path}"

    spec = _load_raw_yaml(path)
    proj_name = registry_name or path.name

    try:
        content = gen_fn(spec, str(path))
        out_path = path / fname
        note = _write_agent_file(out_path, content, proj_name, "sync_agent")
        size_kb = out_path.stat().st_size / 1024
        log.info("sync_agent: wrote %s for %s (%.1f KB)", fname, proj_name, size_kb)
        result = f"Synced {fname} for {proj_name}.\nFile: {out_path}\nSize: {size_kb:.1f} KB"
        if note.startswith("backed up"):
            result += f"\nPrevious version {note}"
        elif note == "unchanged":
            result += "\nContent unchanged; no backup needed."
        return result
    except Exception as e:
        log.error("sync_agent(%s, %s): %s", project, agent, e, exc_info=True)
        return f"Error generating {fname}: {e}"


@mcp.tool()
def agent_status(project: str) -> str:
    """
    Show the sync state of all four agent config files for a project.
    Reports which files exist, when they were last modified, and whether
    they are in sync with the current spec (modified after the spec).
    project: registered name or full path.
    """
    if not AGENT_GEN_AVAILABLE or _agent_gen is None:
        return "agent_generator.py not found. Ensure it is in the Optima directory."
    try:
        path, registry_name = _resolve_project(project)
    except ValueError as e:
        return str(e)
    if not path.exists():
        return f"Path does not exist: {path}"

    proj_name = registry_name or path.name
    status = _agent_gen.get_agent_status(str(path))

    registry = _load_registry()
    last_sync = None
    for name, info in registry.get("projects", {}).items():
        if Path(info.get("path", "")).resolve() == path.resolve():
            last_sync = info.get("last_agent_sync")
            break

    lines = [f"=== Agent Status — {proj_name} ===", ""]
    _DISPLAY = {
        "cursorrules": ".cursorrules",
        "agents_md":   "AGENTS.md",
        "claude_md":   "CLAUDE.md",
        "antigravity": ".antigravity",
    }
    rows = []
    for key, fname in _DISPLAY.items():
        info = status.get(key, {})
        if info.get("exists"):
            sync_icon = "✓" if info.get("in_sync") else "⚠"
            sync_label = "in sync" if info.get("in_sync") else "OUT OF SYNC (spec newer than config)"
            rows.append([f"[{sync_icon}]", fname, info.get("last_modified", ""), sync_label])
        else:
            rows.append(["[ ]", fname, "", "not generated"])
    lines.append(md_table(["", "File", "Last modified", "Status"], rows))
    lines.append("")
    if last_sync:
        try:
            ls_dt = datetime.fromisoformat(last_sync).strftime("%Y-%m-%d %H:%M")
        except Exception:
            ls_dt = last_sync[:16]
        lines.append(f"Last full sync: {ls_dt}")
    else:
        lines.append("Last full sync: never")
    lines.append(f"\nTo regenerate all: optima: sync all agents for {proj_name}")
    return "\n".join(lines)


@mcp.tool()
def install_sync_hook(project: str) -> str:
    """
    Install (or append to) a git post-commit hook that auto-syncs agent configs
    after every commit. Appends to the existing hook if install_drift_hook was
    already run, rather than overwriting it.
    project: registered name or full path.
    """
    try:
        path, registry_name = _resolve_project(project)
    except ValueError as e:
        return str(e)
    if not path.exists():
        return f"Path does not exist: {path}"
    if not path.is_dir():
        return f"Path is not a directory: {path}"

    hooks_dir = path / ".git" / "hooks"
    if not hooks_dir.exists():
        return (
            f"No .git/hooks directory found at {path}.\n"
            "Is this a git repository? Run 'git init' first."
        )

    optima_dir_unix = str(Path(__file__).parent).replace("\\", "/")
    project_path_unix = str(path).replace("\\", "/")
    sync_script = f"{optima_dir_unix}/run_agent_sync.py"

    hook_path = hooks_dir / "post-commit"
    existing_content = ""
    if hook_path.exists():
        try:
            existing_content = hook_path.read_text(encoding="utf-8")
        except OSError:
            pass

    if "run_agent_sync.py" in existing_content:
        return (
            f"Agent sync hook already installed at: {hook_path}\n"
            "It will run automatically after every git commit."
        )

    if existing_content:
        new_content = (
            existing_content.rstrip("\n")
            + "\n\n# Optima agent sync\n"
            + f'python "{sync_script}" "{project_path_unix}"\n'
        )
        action = "appended to existing hook"
    else:
        new_content = (
            "#!/bin/sh\n"
            "# Optima agent sync\n"
            f'python "{sync_script}" "{project_path_unix}"\n'
        )
        action = "installed"

    try:
        hook_path.write_text(new_content, encoding="utf-8")
    except OSError as e:
        return f"Error writing hook file: {e}"

    try:
        import stat
        current_mode = hook_path.stat().st_mode
        hook_path.chmod(current_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    except Exception:
        pass

    proj_name = registry_name or path.name
    return "\n".join([
        f"Agent sync hook {action} for {proj_name}.",
        f"Hook file: {hook_path}",
        f"Script:    {Path(__file__).parent / 'run_agent_sync.py'}",
        "",
        "The hook runs automatically after every 'git commit'.",
        "It updates agent configs only if they have been generated before.",
        f"To generate configs first: optima: sync all agents for {proj_name}",
        "To disable: remove the Optima section from .git/hooks/post-commit",
    ])


# ---------------------------------------------------------------------------
# MCP Tools — v0.8: Dashboard
# ---------------------------------------------------------------------------

@mcp.tool()
def open_dashboard() -> str:
    """Opens the Optima web dashboard at http://localhost:7842"""
    dashboard_path = Path(__file__).parent / "dashboard" / "dashboard.py"
    if not dashboard_path.exists():
        return f"Dashboard not found at {dashboard_path}. Make sure Optima v0.8 is installed."
    try:
        kwargs: dict = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
        if sys.platform == "win32":
            kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
        subprocess.Popen([sys.executable, str(dashboard_path)], **kwargs)
        time.sleep(2)
        webbrowser.open("http://localhost:7842")
        return "Optima Dashboard opened at http://localhost:7842"
    except Exception as e:
        log.error("open_dashboard error: %s", e)
        return f"Failed to open dashboard: {str(e)}"


# ---------------------------------------------------------------------------
# MCP Tools — v0.9: Spec Intelligence
# ---------------------------------------------------------------------------

def _word_overlap_simple(a: str, b: str) -> float:
    wa = set(re.split(r"\W+", a.lower())) - {""}
    wb = set(re.split(r"\W+", b.lower())) - {""}
    if not wa:
        return 0.0
    return len(wa & wb) / len(wa)


@mcp.tool()
def suggest_constraints(project: str) -> str:
    """
    Analyse the codebase for patterns not yet captured in the spec and
    suggest new constraints to add (naming, error-handling, model conventions).
    project: registered name or full path.
    """
    try:
        path, _ = _resolve_project(project)
        if not path.exists():
            return f"Path does not exist: {path}"
        if not SPEC_INTEL_AVAILABLE:
            return "spec_intelligence.py not found in the Optima directory."
        try:
            spec = _load_raw_yaml(path)
        except Exception:
            spec = {}
        suggestions = _spec_intel.suggest_constraints_data(spec, path)
        if not suggestions:
            return (
                f"No new constraint suggestions for {path.name}.\n"
                "The spec already captures detected patterns, or the codebase is too small."
            )
        lines = [f"=== Suggested Constraints for {path.name} ===\n"]
        for i, s in enumerate(suggestions, 1):
            lines.append(f"{i}. Rule:    {s['rule']}")
            lines.append(f"   Context: {s['context']}")
            if s.get("pct"):
                lines.append(f"   Match:   {s['pct']}% of files follow this pattern")
            lines.append(f"   Section: {s.get('add_section', 'conventions')}")
            lines.append("")
        lines.append(
            "To add a suggestion to spec, call:\n"
            f"  update_section('{path.name}', 'conventions.naming', 'your rule here')"
        )
        return "\n".join(lines)
    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("suggest_constraints(%s): %s", project, e, exc_info=True)
        return f"Error generating constraint suggestions: {e}"


@mcp.tool()
def detect_spec_conflicts(project: str) -> str:
    """
    Scan the spec for internal contradictions — tech in both required and
    prohibited, features in both in-scope and out-of-scope, incomplete sections.
    project: registered name or full path.
    """
    try:
        path, _ = _resolve_project(project)
        if not path.exists():
            return f"Path does not exist: {path}"
        try:
            spec = _load_raw_yaml(path)
        except Exception as e:
            return f"Cannot load spec: {e}"

        conflicts: list[str] = []
        tech = spec.get("tech_stack", {}) or {}
        required   = [str(t).lower() for t in (tech.get("required")   or [])]
        prohibited = [str(t).lower() for t in (tech.get("prohibited") or [])]

        for t in required:
            for p in prohibited:
                if t == p or t in p or p in t:
                    conflicts.append(
                        f"CONFLICT: '{t}' appears in both tech_stack.required and tech_stack.prohibited"
                    )

        features   = spec.get("features", {}) or {}
        in_scope   = [str(f).lower() for f in (features.get("in_scope")    or [])]
        out_scope  = [str(f).lower() for f in (features.get("out_of_scope") or [])]
        for fi in in_scope:
            for fo in out_scope:
                if _word_overlap_simple(fi, fo) >= 0.6:
                    conflicts.append(
                        f"CONFLICT: Feature '{fi}' (in_scope) strongly overlaps with '{fo}' (out_of_scope)"
                    )

        arch = spec.get("architecture", {}) or {}
        constraints = [str(c).lower() for c in (arch.get("constraints") or [])]
        for c in constraints:
            for p in prohibited:
                kw = p.split()[0]
                if len(kw) > 3 and kw in c:
                    conflicts.append(
                        f"WARNING: Architecture constraint mentions '{kw}' which is in tech_stack.prohibited"
                    )

        decisions = [str(d).lower() for d in (arch.get("decisions") or [])]
        for d in decisions:
            for p in prohibited:
                kw = p.split()[0]
                if len(kw) > 4 and kw in d:
                    conflicts.append(
                        f"WARNING: Decision mentions '{kw}' which is in tech_stack.prohibited"
                    )

        if not required and prohibited:
            conflicts.append(
                "INFO: tech_stack.required is empty but tech_stack.prohibited has entries. "
                "Consider listing the required tech to make the spec complete."
            )

        for section_name, val in [
            ("goals", spec.get("goals")),
            ("tech_stack.required", required),
            ("features.in_scope", in_scope),
        ]:
            if not val:
                conflicts.append(f"INCOMPLETE: '{section_name}' is empty or missing")

        if not conflicts:
            return (
                f"=== Spec Conflict Check: {path.name} ===\n\n"
                "No conflicts or gaps detected. Spec is internally consistent."
            )

        c_cnt = sum(1 for c in conflicts if c.startswith("CONFLICT"))
        w_cnt = sum(1 for c in conflicts if c.startswith("WARNING"))
        i_cnt = len(conflicts) - c_cnt - w_cnt
        lines = [
            f"=== Spec Conflict Check: {path.name} ===\n",
            f"Found {c_cnt} conflict(s), {w_cnt} warning(s), {i_cnt} info/incomplete\n",
        ]
        for c in conflicts:
            lines.append(f"  * {c}")
        return "\n".join(lines)
    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("detect_spec_conflicts(%s): %s", project, e, exc_info=True)
        return f"Error detecting spec conflicts: {e}"


@mcp.tool()
def spec_coverage_report(project: str) -> str:
    """
    Score how well the codebase matches the spec (0-100) across five categories:
    required tech present, prohibited tech absent, sections complete,
    features present, conventions followed.
    project: registered name or full path.
    """
    try:
        path, _ = _resolve_project(project)
        if not path.exists():
            return f"Path does not exist: {path}"
        if not SPEC_INTEL_AVAILABLE:
            return "spec_intelligence.py not found in the Optima directory."
        try:
            spec = _load_raw_yaml(path)
        except Exception as e:
            return f"Cannot load spec: {e}"

        bd = _spec_intel.calculate_coverage_score(spec, path)
        total   = bd["total"]
        details = bd.get("details", {})
        grade   = (
            "Excellent" if total >= 80
            else "Good" if total >= 60
            else "Needs Work" if total >= 40
            else "Poor"
        )

        def _join(*parts: tuple[str, list]) -> str:
            return "; ".join(f"{label}: {', '.join(items)}" for label, items in parts if items)

        req_detail = _join(
            ("Missing", details.get("required_missing", [])),
            ("Unverified", details.get("required_unverified", [])),
        )
        pro_detail = _join(
            ("Found in code", details.get("prohibited_present", [])),
            ("Unverified", details.get("prohibited_unverified", [])),
        )
        feat_detail = (
            f"Missing: {', '.join(details['features_missing'][:5])}" if details.get("features_missing") else ""
        )
        lines = [
            f"=== Spec Coverage Report: {path.name} ===\n",
            f"Overall Score: {total}/100 ({grade})\n",
            md_table(
                ["Category", "Score", "Details"],
                [
                    ["Required tech present", f"{bd['required_tech']}/20", req_detail],
                    ["Prohibited tech absent", f"{bd['prohibited_absent']}/20", pro_detail],
                    ["Spec sections complete", f"{bd['sections_complete']}/20",
                     f"({details.get('sections_filled', 0)}/{details.get('sections_total', 8)} sections filled)"],
                    ["In-scope features found", f"{bd['features_present']}/20", feat_detail],
                    ["Conventions followed", f"{bd['conventions_followed']}/20",
                     f"({details.get('conventions_followed', 0)}/{details.get('conventions_total', 0)}"
                     " conventions verified)"],
                ],
                ["", "right", ""],
            ),
        ]

        evidence = details.get("tech_evidence") or {}
        if evidence:
            lines.append("\nTech evidence:")
            lines.append(md_table(
                ["Technology", "Verdict", "Evidence"],
                [[t, r.get("status", ""), r.get("evidence", "")] for t, r in evidence.items()],
            ))
            if any(r.get("status") == "unverified" for r in evidence.values()):
                lines.append(
                    "Unverified items are not in Optima's technology alias table (tech_aliases.py), "
                    "so they are not counted in the score."
                )

        if total < 60:
            lines.append(
                "\nTo improve the score:\n"
                "  * Add missing sections with update_section()\n"
                "  * Run suggest_constraints() for pattern-based suggestions\n"
                "  * Run detect_spec_conflicts() to fix contradictions"
            )
        return "\n".join(lines)
    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("spec_coverage_report(%s): %s", project, e, exc_info=True)
        return f"Error generating coverage report: {e}"


@mcp.tool()
def spec_history(project: str, entries: int = 10) -> str:
    """
    Show the last N git commits that are related to spec files
    (trackpilot.yaml, CLAUDE.md, AGENTS.md, conventions) for a project.
    project: registered name or full path.
    entries: max commits to show (default 10).
    """
    try:
        path, _ = _resolve_project(project)
        if not path.exists():
            return f"Path does not exist: {path}"

        head_log = path / ".git" / "logs" / "HEAD"
        if not head_log.exists():
            return "Not a git repository or no commits yet."
        try:
            raw_lines = head_log.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError as e:
            return f"Cannot read git history: {e}"

        commit_lines = [
            ln for ln in raw_lines
            if "\t" in ln and re.search(r"\tcommit", ln)
        ]
        if not commit_lines:
            return "No commit entries found."

        spec_kws = {"trackpilot", "yaml", "claude.md", "agents.md", "spec",
                    "cursorrules", ".antigravity", "requirements", "convention"}

        output: list[str] = [
            f"=== Spec History: {path.name} (last {entries} spec-related commits) ===\n"
        ]
        shown = 0
        for line in reversed(commit_lines):
            if shown >= entries:
                break
            try:
                before_tab, reflog_msg = line.split("\t", 1)
                tokens = before_tab.split()
                if len(tokens) < 5:
                    continue
                new_hash    = tokens[1][:7]
                timestamp   = tokens[-2]
                author_str  = " ".join(tokens[2:-2])
                nm = re.match(r"^(.+?)\s+<[^>]*>$", author_str)
                author_name = nm.group(1) if nm else author_str
                try:
                    date_str = datetime.fromtimestamp(int(timestamp)).strftime("%Y-%m-%d %H:%M")
                except (ValueError, OSError, OverflowError):
                    date_str = timestamp
                colon_pos = reflog_msg.find(":")
                msg = reflog_msg[colon_pos + 1:].strip() if colon_pos != -1 else reflog_msg
                msg_lower = msg.lower()
                is_spec = any(kw in msg_lower for kw in spec_kws) or len(commit_lines) <= entries
                if is_spec:
                    output.append(f"Commit:  {new_hash}  ({date_str})  {author_name}")
                    output.append(f"  {msg}")
                    output.append("")
                    shown += 1
            except Exception:
                continue

        if shown == 0:
            return (
                f"=== Spec History: {path.name} ===\n\n"
                "No spec-related commits found in recent history.\n"
                "(Looked for: trackpilot, yaml, spec, claude.md, agents.md)"
            )
        return "\n".join(output)
    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("spec_history(%s): %s", project, e, exc_info=True)
        return f"Error reading spec history: {e}"


@mcp.tool()
def recommend_spec_improvements(project: str) -> str:
    """
    Run full spec intelligence: coverage report + conflict detection +
    constraint suggestions. Optionally uses Groq AI to synthesise a
    prioritised improvement plan (requires GROQ_API_KEY).
    project: registered name or full path.
    """
    try:
        path, _ = _resolve_project(project)
        if not path.exists():
            return f"Path does not exist: {path}"

        coverage    = spec_coverage_report(project)
        conflicts   = detect_spec_conflicts(project)
        constraints = suggest_constraints(project)
        combined    = "\n\n".join([coverage, "---", conflicts, "---", constraints])

        groq_key = os.environ.get("GROQ_API_KEY", "").strip()
        if not groq_key:
            return (
                combined
                + "\n\n---\n"
                "NOTE: AI synthesis requires a free Groq API key. "
                "Run the dashboard and visit Settings to add one, "
                "or add GROQ_API_KEY to your .env file."
            )

        try:
            from groq_client import GroqCallError, complete
            prompt = (
                f"You are a software spec reviewer. Based on this Optima analysis for "
                f"'{path.name}', provide a concise prioritised list of 3-5 concrete "
                f"improvements the developer should make to the spec. Focus on highest-impact gaps.\n\n"
                + combined
            )
            ai_text = complete(
                [{"role": "user", "content": prompt}],
                api_key=groq_key,
                max_completion_tokens=3000,
                temperature=0.4,
                reasoning_effort="low",
            )
            return combined + "\n\n---\n=== AI Improvement Plan ===\n\n" + ai_text
        except ImportError:
            return combined + "\n\n---\nNOTE: groq package not installed. Run: pip install groq"
        except GroqCallError as e:
            log.error("recommend_spec_improvements groq call: %s", e)
            return combined + f"\n\n---\nNOTE: AI synthesis failed: {e}"
        except Exception as e:
            log.error("recommend_spec_improvements groq call: %s", e)
            return combined + f"\n\n---\nNOTE: AI synthesis failed: {e}"
    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("recommend_spec_improvements(%s): %s", project, e, exc_info=True)
        return f"Error generating spec recommendations: {e}"


# ---------------------------------------------------------------------------
# MCP Tools — v0.12: Change Log
# ---------------------------------------------------------------------------

def _registered_project(project: str) -> tuple[Path, str]:
    """(path, registry name) for a project that must be registered (name or path)."""
    path, name = _resolve_project(project)
    if name:
        return path, name
    target = _changelog.norm_path(path)
    for reg_name, entry in _load_registry().get("projects", {}).items():
        if isinstance(entry, dict) and _changelog.norm_path(entry.get("path", "")) == target:
            return Path(entry["path"]), reg_name
    raise ValueError(f"{path} is not a registered project. Register it first with register_project.")


def _claude_settings_path(scope: str, project: str) -> Path:
    scope = (scope or "user").strip().lower()
    if scope == "user":
        return Path.home() / ".claude" / "settings.json"
    if scope == "project":
        if not project.strip():
            raise ValueError('scope="project" needs the project (registered name or path).')
        path, _ = _resolve_project(project)
        return path / ".claude" / "settings.local.json"
    raise ValueError('scope must be "user" or "project".')


@mcp.tool()
def get_change_log(project: str, editor: str = "", file: str = "", since: str = "", until: str = "",
                   limit: int = 50) -> str:
    """
    Show the Change Log of a project: who changed which lines of which file, newest first.
    Editors: User, AI Agent (Claude Code) and AI Agent (via MCP) are confirmed; AI Agent (likely)
    is inferred by the VS Code extension. Everything is stored locally under ~/.optima/changelog.
    project: registered name or full path.
    editor: optional filter: user, ai, confirmed, likely, claude or mcp.
    file: optional text that the file path must contain.
    since: optional start: YYYY-MM-DD, an ISO time, today, yesterday, or e.g. 7d / 12h.
    until: optional end, same formats as since.
    limit: maximum number of rows (default 50).
    """
    try:
        path, name = _registered_project(project)
        entry = _load_registry().get("projects", {}).get(name, {})
        tracked = _changelog.is_tracked(entry)
        rows = _changelog.query(path, editor=editor, file=file, since=since, until=until)
        limit = max(1, int(limit or 50))
        out = [f"=== Change Log — {name} ===",
               f"Tracking: {'on' if tracked else 'paused'}"]
        if not rows:
            filtered = any(x.strip() for x in (editor, file, since, until))
            out += ["", "No changes match these filters." if filtered else "No changes recorded yet."]
            if not _changelog.hook_installed(Path.home() / ".claude" / "settings.json") and \
                    not _changelog.hook_installed(path / ".claude" / "settings.local.json"):
                out.append("Tip: run install_change_hook so Claude Code edits are recorded as confirmed.")
            return "\n".join(out)
        out += [_changelog.summary_line(rows), "", _changelog.format_table(rows[:limit])]
        if len(rows) > limit:
            out += ["", f"Showing {limit} of {len(rows)} changes. Pass a larger limit or a filter to see more."]
        return "\n".join(out)
    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("get_change_log(%s): %s", project, e, exc_info=True)
        return f"Error reading the change log: {e}"


@mcp.tool()
def set_change_tracking(project: str, enabled: bool) -> str:
    """
    Pause or resume Change Log tracking for a registered project (tracking is on by default).
    Existing history is kept; use clear_change_log to delete it.
    project: registered name or full path.
    enabled: true to record changes, false to pause.
    """
    try:
        _path, name = _registered_project(project)
        registry = _load_registry()
        registry["projects"][name]["change_tracking"] = bool(enabled)
        _save_registry(registry)
        return f"Change tracking for {name} is now {'on' if enabled else 'paused'}."
    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("set_change_tracking(%s): %s", project, e, exc_info=True)
        return f"Error changing tracking: {e}"


@mcp.tool()
def clear_change_log(project: str) -> str:
    """
    Delete a project's Change Log history and its file snapshots (cannot be undone).
    Tracking stays as it is.
    project: registered name or full path.
    """
    try:
        path, name = _registered_project(project)
        _changelog.clear(path)
        return f"Change Log cleared for {name} (history and snapshots deleted)."
    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("clear_change_log(%s): %s", project, e, exc_info=True)
        return f"Error clearing the change log: {e}"


@mcp.tool()
def install_change_hook(scope: str = "user", project: str = "") -> str:
    """
    Install the Claude Code hook that records Claude Code edits in the Change Log as confirmed.
    Merges into the settings file (backup first, existing hooks kept, no duplicates).
    scope: "user" (~/.claude/settings.json, covers every project; default) or "project"
           (<project>/.claude/settings.local.json).
    project: registered name or path; only needed for scope "project".
    """
    try:
        settings = _claude_settings_path(scope, project)
        res = _changelog.install_hook(settings, Path(__file__).parent)
        if not res["changed"]:
            return f"The Optima change hook is already installed in {settings}. Nothing changed."
        lines = [f"Installed the Optima change hook in {settings}."]
        if res["backup"]:
            lines.append(f"Backup of the previous file: {res['backup']}")
        lines.append("Claude Code picks up the change automatically; restart it if edits are not recorded.")
        return "\n".join(lines)
    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("install_change_hook(%s): %s", scope, e, exc_info=True)
        return f"Error installing the change hook: {e}"


@mcp.tool()
def uninstall_change_hook(scope: str = "user", project: str = "") -> str:
    """
    Remove only Optima's Change Log hook from a Claude Code settings file (backup first).
    scope: "user" (~/.claude/settings.json; default) or "project" (<project>/.claude/settings.local.json).
    project: registered name or path; only needed for scope "project".
    """
    try:
        settings = _claude_settings_path(scope, project)
        res = _changelog.uninstall_hook(settings)
        if not res["changed"]:
            return f"The Optima change hook is not installed in {settings}. Nothing changed."
        return f"Removed the Optima change hook from {settings}.\nBackup of the previous file: {res['backup']}"
    except ValueError as e:
        return str(e)
    except Exception as e:
        log.error("uninstall_change_hook(%s): %s", scope, e, exc_info=True)
        return f"Error removing the change hook: {e}"


def _compact_change_logs() -> None:
    """Retention + superseded-event compaction for every registered project (MCP server start)."""
    try:
        for entry in _load_registry().get("projects", {}).values():
            if isinstance(entry, dict) and entry.get("path"):
                _changelog.compact(entry["path"])
        _changelog.enforce_snapshot_cap()
    except Exception as e:
        log.warning("change log compaction failed: %s", e)


# ---------------------------------------------------------------------------
# MCP Tools — v0.3: Natural language dispatcher
# ---------------------------------------------------------------------------

@mcp.tool()
def optima(command: str) -> str:
    """
    Main entry point for Optima. Accepts a natural language command and
    dispatches to the correct underlying tool automatically.

    Examples:
      "optima: health"
      "optima: list my projects"
      "optima: session context for OutreachOS"
      "optima: compare code to spec in OutreachOS"
      "optima: last 5 commits in OutreachOS"
      "optima: validate OutreachOS"
      "optima: register MyProject /path/to/myproject"
      "optima: search for PostgreSQL"
      "optima: which projects use React"
      "optima: create spec for MyProject using fastapi template"
      "optima: export OutreachOS as markdown"
      "optima: generate pdf for OutreachOS"
      "optima: create claudemd for OutreachOS"
      "optima: detect drift in OutreachOS"
      "optima: show drift history for OutreachOS"
      "optima: resolve drift for OutreachOS abc1234"
      "optima: install drift hook for OutreachOS"
    """
    try:
        registry = _load_registry()
        known_projects = list(registry.get("projects", {}).keys())
    except Exception:
        known_projects = []

    tool, payload = _optima_plan(command, known_projects)
    if tool is None:
        return payload
    # Look the tool up at call time (cli.py replaces open_dashboard in this module).
    return globals()[tool](**payload)


# ---------------------------------------------------------------------------
# optima() routing
# ---------------------------------------------------------------------------

# Rules for the optima() dispatcher: (rule, trigger phrases). The rule whose matching phrase
# is LONGEST wins, so "spec coverage for X" beats "spec for X", "drift history" beats "drift",
# and "sync claude" beats "claude.md". Ties go to the earlier rule. Phrases match as
# substrings of the command after the project name, any path and any free-text argument
# (search keyword, register arguments) are removed, so "spec for HealthApp" is not "health".
_OPTIMA_RULES: list[tuple[str, tuple[str, ...]]] = [
    ("from_readme",   ("generate spec", "create spec", "from readme", "auto generate", "auto-generate")),
    ("sync_all",      ("sync all agent", "generate agent config", "generate all agent", "update all agent",
                       "sync agents for")),
    ("sync_agent",    ("sync cursor", "sync codex", "sync claude", "sync antigravity")),
    ("sync_hook",     ("install sync hook", "agent sync hook", "sync hook")),
    ("drift_hook",    ("install hook", "auto drift", "drift hook", "post commit", "post-commit")),
    ("drift_history", ("drift history", "show drift", "past drift", "drift log")),
    ("resolve_drift", ("resolve drift", "mark resolved", "fix drift", "dismiss")),
    ("detect_drift",  ("detect drift", "check drift", "analyse", "analyze", "check commit", "drift")),
    ("compare",       ("compare", "violations", "scan code", "check code")),
    ("validate",      ("check spec", "validate", "missing", "complete")),
    ("agent_status",  ("agent status", "check agent", "which agent", "agent files", "agent sync")),
    ("health",        ("health", "status", "check", "version", "diagnostic")),
    ("diff",          ("commit", "git", "history", "diff", "changes")),
    ("search",        ("search", "which project", "lookup")),
    ("sources",       ("sources", "find sources", "what files", "spec files")),
    ("export",        ("export", "save as", "generate pdf", "generate markdown", "claudemd", "claude.md")),
    ("register",      ("register",)),
    ("registered",    ("registered", "registry", "my project")),
    ("list_projects", ("list", "scan", "find project", "show project")),
    ("session",       ("session", "context", "briefing", "orient", "start", "begin")),
    ("section",       ("section", "get section", "show section")),
    ("decision",      ("decision", "log decision", "record decision")),
    ("update",        ("update", "add to", "append", "write")),
    ("get_spec",      ("spec", "requirements", "get spec", "load spec", "show spec")),
    ("dashboard",     ("dashboard", "open dashboard", "web ui", "browser")),
    ("coverage",      ("coverage", "spec coverage", "coverage report", "spec score")),
    ("conflicts",     ("conflict", "spec conflict", "contradictions", "inconsistencies")),
    ("suggest",       ("suggest constraints", "suggest rules", "missing rules", "constraint suggestions")),
    ("spec_history",  ("spec history", "spec changes", "spec commits", "spec log")),
    ("recommend",     ("recommend", "improve spec", "spec improvements", "spec analysis",
                       "analyse spec", "analyze spec")),
    ("change_log",    ("change log", "changelog", "who changed", "who edited", "who modified", "edit history",
                       "edit log", "recent edits", "ai edits", "ai changes")),
    ("pause_tracking", ("pause tracking", "stop tracking", "disable tracking", "pause change", "turn off tracking")),
    ("resume_tracking", ("resume tracking", "start tracking", "enable tracking", "resume change", "turn on tracking")),
    ("clear_change_log", ("clear change log", "clear changelog", "clear history", "delete change log",
                          "reset change log")),
    ("uninstall_change_hook", ("uninstall change hook", "remove change hook", "uninstall claude hook",
                               "remove claude hook")),
    ("install_change_hook", ("install change hook", "change hook", "claude hook", "claude code hook")),
]

# Bare "drift" means detect_drift only when none of these appear.
_DRIFT_NOT_DETECT = ("history", "log", "resolved", "resolve", "hook", "post commit", "post-commit")

# Phrases followed by a free-text argument. Text after the first one is not used for routing.
_ARGUMENT_TRIGGERS = ("search", "lookup", "which project", "register ")

_SEARCH_TRIGGERS = (
    "search for ", "search ",
    "lookup ",
    "which projects use ", "which projects have ",
    "which project use ", "which project have ",
)

_OPTIMA_SECTION_KEYWORDS = [
    "goals", "tech_stack", "architecture", "features",
    "constraints", "decisions", "conventions", "notes", "api_contracts",
]


def _looks_like_path(word: str) -> bool:
    return "\\" in word or "/" in word or (":" in word and len(word) > 2)


def _optima_route(text: str) -> str | None:
    """Name of the rule whose longest matching phrase is longest (earliest rule on ties)."""
    best: tuple[int, int] | None = None  # (phrase length, -rule index)
    best_rule: str | None = None
    for index, (rule, phrases) in enumerate(_OPTIMA_RULES):
        for phrase in phrases:
            if phrase not in text:
                continue
            if rule == "detect_drift" and phrase == "drift" and any(w in text for w in _DRIFT_NOT_DETECT):
                continue
            score = (len(phrase), -index)
            if best is None or score > best:
                best, best_rule = score, rule
    return best_rule


def _optima_plan(command: str, known_projects: list[str]) -> tuple[str | None, Any]:
    """
    Decide what optima(command) does, without doing it.
    Returns (tool_name, kwargs) to call a tool, or (None, text) to answer directly.
    """
    command = command.strip()
    # Drop a leading "optima:" so it is not mistaken for a path or matched as text.
    command = re.sub(r"^optima\s*:\s*", "", command, flags=re.IGNORECASE)
    cmd = command.lower()
    words = command.split()

    def _find_project() -> str | None:
        for proj in known_projects:
            if proj.lower() in cmd:
                return proj
        return None

    def _find_section() -> str | None:
        for kw in _OPTIMA_SECTION_KEYWORDS:
            if kw in cmd or kw.replace("_", " ") in cmd:
                return kw
        return None

    def _find_path() -> str | None:
        for word in words:
            if _looks_like_path(word):
                return word
        return None

    def _need_project() -> tuple[None, str]:
        proj_list = ", ".join(known_projects) if known_projects else "none registered"
        return None, f"Which project? Registered projects are: {proj_list}"

    def _number(default: int) -> int:
        m = re.search(r"\b(\d+)\b", command)
        return int(m.group(1)) if m else default

    # Create spec from template: the sentence also contains "create spec", and the template
    # name is an argument, so this is decided before phrase matching.
    if "template" in cmd:
        template_name = None
        for tname in _TEMPLATE_DESCRIPTIONS:
            if tname in cmd:
                template_name = tname
                break
        if not template_name:
            available = md_table(["Template", "Description"], [[n, d] for n, d in _TEMPLATE_DESCRIPTIONS.items()])
            return None, (
                "Available templates:\n\n" + available + "\n\n"
                "Example: 'optima: create spec for MyProject using fastapi template'"
            )
        proj = _find_project()
        if not proj:
            return _need_project()
        return "create_spec_from_template", {"project": proj, "template": template_name}

    # Text used for routing: no free-text argument, project name or path.
    text = cmd
    cuts = [(text.find(t), t) for t in _ARGUMENT_TRIGGERS if t in text]
    if cuts:
        pos, trig = min(cuts)
        text = text[:pos + len(trig)]
    proj_for_text = _find_project()
    if proj_for_text:
        text = re.sub(r"(?<![a-z0-9_])" + re.escape(proj_for_text.lower()) + r"(?![a-z0-9_])", " ", text)
    text = " ".join(w for w in text.split() if not _looks_like_path(w))

    rule = _optima_route(text)
    if rule is None:
        return None, _optima_help()

    # Rules that do not need a project.
    if rule == "health":
        return "health_check", {}
    if rule == "dashboard":
        return "open_dashboard", {}
    if rule == "registered":
        return "list_registered_projects", {}
    if rule in ("install_change_hook", "uninstall_change_hook"):
        proj_h = _find_project()
        if "project" in text and proj_h:
            return rule, {"scope": "project", "project": proj_h}
        return rule, {"scope": "user"}
    if rule == "list_projects":
        return "list_projects", {}
    if rule == "search":
        keyword = ""
        for trigger in _SEARCH_TRIGGERS:
            idx = cmd.find(trigger)
            if idx != -1:
                keyword = command[idx + len(trigger):].strip()
                break
        if not keyword:
            return None, (
                "Search for what?\n"
                "Examples:\n"
                "  'optima: search for PostgreSQL'\n"
                "  'optima: which projects use React'"
            )
        return "search_spec", {"keyword": keyword}
    if rule == "register":
        proj_path = _find_path()
        proj_name = None
        for i, w in enumerate(words):
            if w.lower() == "register" and i + 1 < len(words):
                candidate = words[i + 1]
                if not _looks_like_path(candidate):
                    proj_name = candidate
                break
        if not proj_name:
            return None, "Usage: register <ProjectName> <C:\\path\\to\\project>"
        if not proj_path:
            return None, f"Usage: register {proj_name} <C:\\path\\to\\project>"
        return "register_project", {"name": proj_name, "path": proj_path}

    proj = _find_project()
    if not proj:
        return _need_project()

    if rule == "from_readme":
        return "update_spec_from_readme", {"project": proj}
    if rule == "sync_all":
        return "sync_all_agents", {"project": proj}
    if rule == "sync_agent":
        agent_key = "cursor"
        if "codex" in cmd:
            agent_key = "codex"
        elif "claude" in cmd:
            agent_key = "claude"
        elif "antigravity" in cmd:
            agent_key = "antigravity"
        return "sync_agent", {"project": proj, "agent": agent_key}
    if rule == "sync_hook":
        return "install_sync_hook", {"project": proj}
    if rule == "drift_hook":
        return "install_drift_hook", {"project": proj}
    if rule == "drift_history":
        return "get_drift_history", {"project": proj, "limit": _number(10)}
    if rule == "resolve_drift":
        event_id = ""
        for word in words:
            wl = word.lower()
            if len(wl) in (7, 8) and re.match(r"^[a-f0-9]+$", wl):
                event_id = wl
                break
        return "mark_drift_resolved", {"project": proj, "event_id": event_id}
    if rule == "detect_drift":
        return "detect_drift", {"project": proj, "commits": _number(1)}
    if rule == "compare":
        return "compare_spec_to_code", {"project": proj}
    if rule == "validate":
        return "validate_spec", {"project_path": proj}
    if rule == "agent_status":
        return "agent_status", {"project": proj}
    if rule == "diff":
        return "get_diff_summary", {"project": proj, "commits": _number(5)}
    if rule == "sources":
        return "find_spec_sources", {"project_path": proj}
    if rule == "export":
        fmt = "markdown"
        if "pdf" in cmd:
            fmt = "pdf"
        elif any(kw in cmd for kw in ("claudemd", "claude.md", "claude md")):
            fmt = "claudemd"
        return "export_spec", {"project": proj, "format": fmt}
    if rule == "session":
        return "get_session_context", {"project": proj}
    if rule == "section":
        section = _find_section()
        if not section:
            return None, f"Which section? Known sections: {', '.join(_OPTIMA_SECTION_KEYWORDS)}"
        return "get_section", {"project_path": proj, "section": section}
    if rule == "decision":
        return None, (
            f"To log a decision for {proj}, call:\n"
            f"  add_decision('{proj}', 'decision text', 'reason text')"
        )
    if rule == "update":
        section = _find_section()
        if not section:
            return None, (
                f"Which section? Known sections: {', '.join(_OPTIMA_SECTION_KEYWORDS)}\n"
                f"Then call: update_section('{proj}', '<section>', 'content')"
            )
        return None, (
            f"To update '{section}' in {proj}, call:\n"
            f"  update_section('{proj}', '{section}', 'your content here')"
        )
    if rule == "get_spec":
        return "get_spec", {"project_path": proj}
    if rule == "coverage":
        return "spec_coverage_report", {"project": proj}
    if rule == "conflicts":
        return "detect_spec_conflicts", {"project": proj}
    if rule == "suggest":
        return "suggest_constraints", {"project": proj}
    if rule == "spec_history":
        return "spec_history", {"project": proj}
    if rule == "recommend":
        return "recommend_spec_improvements", {"project": proj}
    if rule == "change_log":
        kwargs: dict = {"project": proj}
        for word, value in (("claude", "claude"), ("likely", "likely"), ("mcp", "mcp"), ("ai", "ai"), ("user", "user")):
            if re.search(r"\b" + word + r"\b", text):
                kwargs["editor"] = value
                break
        if re.search(r"\btoday\b", text):
            kwargs["since"] = "today"
        return "get_change_log", kwargs
    if rule == "pause_tracking":
        return "set_change_tracking", {"project": proj, "enabled": False}
    if rule == "resume_tracking":
        return "set_change_tracking", {"project": proj, "enabled": True}
    if rule == "clear_change_log":
        return "clear_change_log", {"project": proj}
    return None, _optima_help()


def _optima_help() -> str:
    help_groups: list[tuple[str, list[list[str]]]] = [
        ("", [
            ["health / status / version", "health check"],
            ["list my projects", "scan for projects"],
            ["registered / my projects", "show registry"],
            ["session context for <project>", "session briefing"],
            ["spec for <project>", "load full spec"],
            ["section <name> for <project>", "get one section"],
            ["validate <project>", "check spec coverage"],
            ["sources for <project>", "find spec files"],
            ["compare code in <project>", "spec vs code check"],
            ["last 5 commits in <project>", "git history"],
            ["update <section> in <project>", "write to spec"],
            ["decision for <project>", "log architecture decision"],
            ["generate spec for <project>", "create trackpilot.yaml from README"],
            ["register <name> <path>", "add project to registry"],
            ["search for <keyword>", "search specs across all projects"],
            ["which projects use <keyword>", "search specs across all projects"],
            ["create spec for <proj> using <tpl> template", "generate from template (fastapi/react/fullstack/cli/mcp)"],
            ["export <project> as markdown", "export spec as .md file"],
            ["export <project> as pdf", "export spec as .pdf file"],
            ["create claudemd for <project>", "export spec as CLAUDE.md"],
            ["detect drift in <project>", "AI drift check on last commit (requires Groq key)"],
            ["show drift history for <project>", "show past drift events"],
            ["resolve drift for <project> <event_id>", "mark a drift event resolved"],
            ["install drift hook for <project>", "auto-run drift check after every commit"],
        ]),
        ("v0.7 — Multi-agent support:", [
            ["sync all agents for <project>", "generate .cursorrules, AGENTS.md, CLAUDE.md, .antigravity"],
            ["sync cursor for <project>", "regenerate .cursorrules only"],
            ["sync codex for <project>", "regenerate AGENTS.md only"],
            ["sync claude for <project>", "regenerate CLAUDE.md only"],
            ["sync antigravity for <project>", "regenerate .antigravity only"],
            ["agent status for <project>", "show which configs exist and are in sync"],
            ["install sync hook for <project>", "auto-sync agent configs after every commit"],
        ]),
        ("v0.8 — Web Dashboard:", [
            ["open dashboard / web ui / browser", "open Optima Dashboard at http://localhost:7842"],
        ]),
        ("v0.12 — Change Log:", [
            ["change log for <project>", "who changed which lines (User / AI Agent), newest first"],
            ["who changed <project> today", "today's changes"],
            ["ai changes in <project>", "only AI Agent changes"],
            ["pause tracking for <project>", "stop recording changes (history kept)"],
            ["resume tracking for <project>", "record changes again"],
            ["clear change log for <project>", "delete history and snapshots"],
            ["install change hook", "record Claude Code edits as confirmed (user settings)"],
            ["uninstall change hook", "remove Optima's Claude Code hook"],
        ]),
        ("v0.9 — Spec Intelligence:", [
            ["spec coverage for <project>", "score spec vs codebase (0-100)"],
            ["spec conflicts for <project>", "detect internal contradictions"],
            ["suggest constraints for <project>", "infer missing rules from code patterns"],
            ["spec history for <project>", "git commits touching spec files"],
            ["recommend improvements for <project>", "full analysis + optional AI synthesis"],
        ]),
    ]
    help_lines = ["Optima — available commands:", ""]
    for title, rows in help_groups:
        if title:
            help_lines += [title, ""]
        help_lines += [md_table(["Command", "Action"], rows), ""]
    return "\n".join(help_lines)


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    log.info("Optima v%s starting...", SERVER_VERSION)
    _start_file_watcher()
    threading.Thread(target=_compact_change_logs, name="optima-changelog-compact", daemon=True).start()
    mcp.run()
