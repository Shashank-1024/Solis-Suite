import json
import logging
import re
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

import yaml

try:
    import tomllib
except ImportError:
    try:
        import tomli as tomllib  # type: ignore
    except ImportError:
        tomllib = None  # type: ignore

LOG_FILE = Path(__file__).parent / "trackpilot.log"
logging.basicConfig(
    filename=str(LOG_FILE),
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
)
log = logging.getLogger("spec_loader")

MAX_FILE_BYTES = 100 * 1024  # 100 KB
MAX_CHARS = 10_000

SKIP_DIRS = {
    "node_modules", ".git", ".venv", "venv", "__pycache__",
    "dist", "build", ".next", ".nuxt", ".parcel-cache", "coverage",
}

KEYWORD_PATTERNS = ["spec", "requirements", "constraints", "brief", "scope"]

SECTION_HEADING_MAP: dict[str, list[str]] = {
    "goals":        ["goal", "objective", "purpose", "aim", "vision", "mission"],
    "tech_stack":   ["tech stack", "technology", "technologies", "stack", "tools", "dependencies", "libs", "libraries"],
    "constraints":  ["constraint", "limitation", "restriction", "assumption", "rules", "instruction"],
    "out_of_scope": ["out of scope", "non-goal", "not included", "excluded", "won't", "will not"],
    "architecture": ["architecture", "design", "system design", "structure", "diagram", "overview"],
    "requirements": ["requirement", "functional", "non-functional", "acceptance criteria"],
    "features":     ["feature", "functionality", "capability", "user stor"],
    "notes":        ["note", "remark", "additional", "misc"],
    "conventions":  ["convention", "coding style", "style guide", "standard", "rule"],
    "api_contracts":["api", "endpoint", "interface", "contract", "route"],
    "project":      ["project", "about", "introduction", "summary", "description"],
}

# ---------------------------------------------------------------------------
# In-memory spec cache — invalidated by file watcher on change
# ---------------------------------------------------------------------------

_SPEC_CACHE: dict[str, dict] = {}


def cache_get(path: Path) -> dict | None:
    key = str(path.resolve())
    entry = _SPEC_CACHE.get(key)
    return entry["spec"] if entry else None


def cache_set(path: Path, spec: dict) -> None:
    key = str(path.resolve())
    _SPEC_CACHE[key] = {"spec": spec, "loaded_at": datetime.now().isoformat()}


def cache_invalidate(path: Path) -> None:
    key = str(path.resolve())
    _SPEC_CACHE.pop(key, None)
    log.info("Cache invalidated for %s", path)


def cache_status(path: Path) -> str:
    key = str(path.resolve())
    entry = _SPEC_CACHE.get(key)
    if entry:
        return f"cached (loaded at {entry['loaded_at']})"
    return "not cached"


# ---------------------------------------------------------------------------
# Low-level file helpers
# ---------------------------------------------------------------------------

def _is_binary(path: Path) -> bool:
    try:
        with path.open("rb") as f:
            chunk = f.read(1024)
        return b"\x00" in chunk
    except OSError:
        return True


def _safe_read(path: Path) -> tuple[str | None, str | None]:
    """Return (content, truncation_note). Returns (None, None) on error."""
    try:
        size = path.stat().st_size
        with path.open("r", encoding="utf-8", errors="replace") as f:
            content = f.read(MAX_CHARS + 1)
        if len(content) > MAX_CHARS:
            content = content[:MAX_CHARS]
            note = (
                f"[File truncated — showing first {MAX_CHARS:,} characters "
                f"of {size:,}-byte file: {path.name}]"
            )
            return content, note
        return content, None
    except (OSError, PermissionError) as e:
        log.error("Cannot read %s: %s", path, e)
        return None, None


# ---------------------------------------------------------------------------
# Format parsers
# ---------------------------------------------------------------------------

def _parse_yaml_file(path: Path) -> dict[str, Any] | None:
    content, _ = _safe_read(path)
    if content is None:
        return None
    try:
        data = yaml.safe_load(content)
        return data if isinstance(data, dict) else None
    except yaml.YAMLError as e:
        log.error("YAML parse error in %s: %s", path, e)
        return None


def _normalize_heading(heading: str) -> str | None:
    """Map a heading string to a canonical section key."""
    h = heading.lower().strip()
    for key, aliases in SECTION_HEADING_MAP.items():
        for alias in aliases:
            if alias in h:
                return key
    return None


# Bold headings: **Tech Stack:** or **Tech Stack**
_BOLD_HEADING_RE = re.compile(r"^\*{1,2}([^*]+?)\*{1,2}:?\s*$")
# Plain label headings: "Tech Stack:" — capital first letter, letters/spaces only, ends with colon
_LABEL_HEADING_RE = re.compile(r"^([A-Z][A-Za-z0-9 ]{2,35}):\s*$")


def _extract_alt_heading(line: str) -> str | None:
    """
    Detect bold (**Heading:**) or plain-label (Heading:) headings.
    Returns heading text only if it maps to a known section — avoids false positives.
    """
    stripped = line.strip()
    text = None
    m = _BOLD_HEADING_RE.match(stripped)
    if m:
        text = m.group(1).strip().rstrip(":")
    else:
        m = _LABEL_HEADING_RE.match(stripped)
        if m:
            text = m.group(1).strip()
    if text and _normalize_heading(text):
        return text
    return None


def _parse_markdown(path: Path) -> dict[str, Any]:
    content, truncation_note = _safe_read(path)
    if content is None:
        return {}

    result: dict[str, Any] = {}
    current_heading: str | None = None
    current_lines: list[str] = []
    preamble_lines: list[str] = []
    in_preamble = True
    blockquote_lines: list[str] = []

    for line in content.splitlines():
        # Standard ## heading
        m = re.match(r"^#{1,3}\s+(.+)", line)
        if m:
            if in_preamble:
                in_preamble = False
                preamble = "\n".join(preamble_lines).strip()
                if preamble:
                    result.setdefault("_preamble", []).append(preamble)
            else:
                _commit_section(result, current_heading, current_lines)
            current_heading = m.group(1).strip()
            current_lines = []
            continue

        # Blockquote lines — collected separately and added to notes
        if line.startswith(">"):
            bq_content = line.lstrip(">").strip()
            if bq_content:
                blockquote_lines.append(bq_content)
            continue

        # Bold/plain-label headings (only recognised after preamble ends)
        if not in_preamble:
            alt = _extract_alt_heading(line)
            if alt:
                _commit_section(result, current_heading, current_lines)
                current_heading = alt
                current_lines = []
                continue

        if in_preamble:
            preamble_lines.append(line)
        else:
            # Numbered lists, nested lists, and inline code are captured verbatim
            current_lines.append(line)

    if in_preamble:
        preamble = "\n".join(preamble_lines).strip()
        if preamble:
            result["_raw"] = preamble
    else:
        _commit_section(result, current_heading, current_lines)

    # Blockquotes appended under notes
    if blockquote_lines:
        bq_text = "\n".join(f"> {ln}" for ln in blockquote_lines)
        existing = result.get("notes", "")
        result["notes"] = (existing + "\n\n" + bq_text).strip() if existing else bq_text

    if truncation_note:
        result["_truncation"] = truncation_note

    return result


def _commit_section(result: dict, heading: str | None, lines: list[str]) -> None:
    if heading is None:
        return
    body = "\n".join(lines).strip()
    if not body:
        return
    key = _normalize_heading(heading)
    if key:
        existing = result.get(key, "")
        result[key] = (existing + "\n\n" + body).strip() if existing else body
    else:
        safe_key = f"_heading:{heading}"
        existing = result.get(safe_key, "")
        result[safe_key] = (existing + "\n\n" + body).strip() if existing else body


def _parse_package_json(path: Path) -> dict[str, Any]:
    content, truncation_note = _safe_read(path)
    if content is None:
        return {}
    try:
        data = json.loads(content)
    except json.JSONDecodeError as e:
        log.error("JSON parse error in %s: %s", path, e)
        return {}

    result: dict[str, Any] = {}
    if data.get("description"):
        result["project"] = f"Name: {data.get('name', 'unknown')}\nDescription: {data['description']}"
    if data.get("dependencies"):
        deps = ", ".join(data["dependencies"].keys())
        result["tech_stack"] = f"Dependencies: {deps}"
    if data.get("devDependencies"):
        dev = ", ".join(data["devDependencies"].keys())
        existing = result.get("tech_stack", "")
        result["tech_stack"] = (existing + f"\nDev dependencies: {dev}").strip()
    if data.get("scripts"):
        scripts = "\n".join(f"  {k}: {v}" for k, v in data["scripts"].items())
        result["_scripts"] = f"NPM scripts:\n{scripts}"
    if truncation_note:
        result["_truncation"] = truncation_note
    return result


def _parse_toml(path: Path) -> dict[str, Any]:
    if tomllib is None:
        return {"_raw": f"[{path.name} found but tomllib/tomli not installed — run: pip install tomli]"}
    content, truncation_note = _safe_read(path)
    if content is None:
        return {}
    try:
        data = tomllib.loads(content)
    except Exception as e:
        log.error("TOML parse error in %s: %s", path, e)
        return {}

    result: dict[str, Any] = {}
    proj = data.get("project", data.get("tool", {}).get("poetry", {}))
    name = proj.get("name", "")
    desc = proj.get("description", "")
    if name or desc:
        result["project"] = f"Name: {name}\nDescription: {desc}".strip()
    deps = proj.get("dependencies", [])
    if deps:
        if isinstance(deps, list):
            result["tech_stack"] = "Dependencies: " + ", ".join(str(d) for d in deps)
        elif isinstance(deps, dict):
            result["tech_stack"] = "Dependencies: " + ", ".join(deps.keys())
    if truncation_note:
        result["_truncation"] = truncation_note
    return result


def _flatten_trackpilot_yaml(data: dict) -> dict[str, Any]:
    """Convert structured trackpilot.yaml into the flat section dict used internally."""
    result: dict[str, Any] = {}

    def _list_to_text(items: list, prefix: str = "") -> str:
        return "\n".join(f"  - {prefix}{item}" for item in items)

    proj = data.get("project", {})
    if proj:
        parts = []
        if proj.get("name"):
            parts.append(f"Name: {proj['name']}")
        if proj.get("description"):
            parts.append(f"Description: {proj['description']}")
        if proj.get("status"):
            parts.append(f"Status: {proj['status']}")
        if parts:
            result["project"] = "\n".join(parts)

    goals = data.get("goals", {})
    if goals:
        parts = []
        if goals.get("primary"):
            parts.append("Primary goals:\n" + _list_to_text(goals["primary"]))
        if goals.get("secondary"):
            parts.append("Secondary goals:\n" + _list_to_text(goals["secondary"]))
        if parts:
            result["goals"] = "\n".join(parts)

    tech = data.get("tech_stack", {})
    if tech:
        parts = []
        if tech.get("required"):
            parts.append("Required:\n" + _list_to_text(tech["required"]))
        if tech.get("prohibited"):
            parts.append("Prohibited:\n" + _list_to_text(tech["prohibited"]))
        if parts:
            result["tech_stack"] = "\n".join(parts)

    arch = data.get("architecture", {})
    if arch:
        parts = []
        if arch.get("pattern"):
            parts.append(f"Pattern: {arch['pattern']}")
        if arch.get("decisions"):
            decision_lines = []
            for item in arch["decisions"]:
                if isinstance(item, dict):
                    dec = item.get("decision", "")
                    reason = item.get("reason", "")
                    when = item.get("date", "")
                    who = item.get("made_by", "")
                    line = f"  - {dec}"
                    if reason:
                        line += f"\n      reason: {reason}"
                    if when or who:
                        line += f"\n      [{', '.join(filter(None, [when, who]))}]"
                    decision_lines.append(line)
                else:
                    decision_lines.append(f"  - {item}")
            parts.append("Decisions:\n" + "\n".join(decision_lines))
        if arch.get("constraints"):
            parts.append("Constraints:\n" + _list_to_text(arch["constraints"]))
            result["constraints"] = "Architecture constraints:\n" + _list_to_text(arch["constraints"])
        if parts:
            result["architecture"] = "\n".join(parts)

    features = data.get("features", {})
    if features:
        parts = []
        if features.get("in_scope"):
            parts.append("In scope:\n" + _list_to_text(features["in_scope"]))
        if features.get("out_of_scope"):
            parts.append("Out of scope:\n" + _list_to_text(features["out_of_scope"]))
            result["out_of_scope"] = _list_to_text(features["out_of_scope"])
        if parts:
            result["features"] = "\n".join(parts)

    if data.get("api_contracts"):
        result["api_contracts"] = _list_to_text(data["api_contracts"])

    conventions = data.get("conventions", {})
    if conventions:
        parts = []
        if conventions.get("naming"):
            parts.append("Naming:\n" + _list_to_text(conventions["naming"]))
        if conventions.get("file_structure"):
            parts.append("File structure:\n" + _list_to_text(conventions["file_structure"]))
        if conventions.get("other"):
            parts.append("Other:\n" + _list_to_text(conventions["other"]))
        if parts:
            result["conventions"] = "\n".join(parts)

    if data.get("notes"):
        notes = data["notes"]
        if isinstance(notes, list):
            result["notes"] = _list_to_text(notes)
        else:
            result["notes"] = str(notes)

    return result


# ---------------------------------------------------------------------------
# File discovery
# ---------------------------------------------------------------------------

def discover_spec_files(project_path: Path) -> list[tuple[Path, str, str]]:
    """
    Return (path, format, confidence) tuples in priority order.
    Skips binary files and non-existent files silently.
    """
    found: list[tuple[Path, str, str]] = []
    seen: set[Path] = set()

    def _add(p: Path, fmt: str, confidence: str) -> None:
        try:
            rp = p.resolve()
        except OSError:
            return
        if rp in seen:
            return
        if not p.exists() or not p.is_file():
            return
        if _is_binary(p):
            return
        seen.add(rp)
        found.append((p, fmt, confidence))

    _add(project_path / "trackpilot.yaml", "trackpilot_yaml", "high")
    _add(project_path / "trackpilot.yml",  "trackpilot_yaml", "high")
    _add(project_path / "CLAUDE.md",        "markdown",        "high")
    _add(project_path / "AGENTS.md",        "markdown",        "high")
    _add(project_path / "README.md",        "markdown",        "medium")

    for name in ("requirements.md", "REQUIREMENTS.md", "spec.md", "SPEC.md"):
        _add(project_path / name, "markdown", "high")

    docs_dir = project_path / "docs"
    if docs_dir.is_dir():
        for md_file in sorted(docs_dir.glob("*.md")):
            _add(md_file, "markdown", "medium")

    try:
        for f in sorted(project_path.iterdir()):
            if f.is_file() and f.suffix.lower() in (".md", ".txt"):
                stem_lower = f.stem.lower()
                if any(kw in stem_lower for kw in KEYWORD_PATTERNS):
                    fmt = "markdown" if f.suffix.lower() == ".md" else "text"
                    _add(f, fmt, "medium")
    except PermissionError:
        pass

    _add(project_path / "package.json",   "package_json",  "low")
    _add(project_path / "pyproject.toml", "toml",          "low")
    _add(project_path / "setup.py",       "python_setup",  "low")

    return found


def _detect_monorepo_subprojects(project_path: Path) -> list[str]:
    subprojects: list[str] = []
    try:
        for subdir in sorted(project_path.iterdir()):
            if not subdir.is_dir():
                continue
            if subdir.name in SKIP_DIRS or subdir.name.startswith("."):
                continue
            if discover_spec_files(subdir):
                subprojects.append(str(subdir))
    except PermissionError:
        pass
    return subprojects


# ---------------------------------------------------------------------------
# Spec loading and merging
# ---------------------------------------------------------------------------

def load_spec(project_path: Path) -> dict[str, Any]:
    """
    Load and merge all spec sources from project_path.
    Checks in-memory cache first; caches result on miss.
    Returns: sources, sections, monorepo_subprojects, no_specs_found
    """
    cached = cache_get(project_path)
    if cached is not None:
        return cached

    spec_files = discover_spec_files(project_path)
    result: dict[str, Any] = {
        "sources": [],
        "sections": {},
        "monorepo_subprojects": [],
        "no_specs_found": False,
    }

    if not spec_files:
        result["no_specs_found"] = True
        result["monorepo_subprojects"] = _detect_monorepo_subprojects(project_path)
        cache_set(project_path, result)
        return result

    for file_path, fmt, _confidence in spec_files:
        try:
            rel = str(file_path.relative_to(project_path))
        except ValueError:
            rel = file_path.name

        result["sources"].append(rel)
        parsed: dict[str, Any] = {}

        if fmt == "trackpilot_yaml":
            raw = _parse_yaml_file(file_path)
            if raw:
                parsed = _flatten_trackpilot_yaml(raw)
        elif fmt in ("markdown", "text"):
            parsed = _parse_markdown(file_path)
        elif fmt == "package_json":
            parsed = _parse_package_json(file_path)
        elif fmt == "toml":
            parsed = _parse_toml(file_path)
        elif fmt == "python_setup":
            parsed = {"_raw": f"[{file_path.name} detected — Python project]"}

        for section, content in parsed.items():
            if isinstance(content, list):
                content_str = "\n".join(str(item) for item in content)
            elif isinstance(content, dict):
                content_str = "\n".join(f"  {k}: {v}" for k, v in content.items())
            else:
                content_str = str(content)

            if section not in result["sections"]:
                result["sections"][section] = []
            result["sections"][section].append({"source": rel, "content": content_str})

    result["monorepo_subprojects"] = _detect_monorepo_subprojects(project_path)
    cache_set(project_path, result)
    return result


# ---------------------------------------------------------------------------
# Text formatting
# ---------------------------------------------------------------------------

DISPLAY_ORDER = [
    "project", "goals", "tech_stack", "architecture", "features",
    "out_of_scope", "constraints", "requirements", "api_contracts",
    "conventions", "notes",
]


def format_spec_as_text(spec: dict, project_path: Path) -> str:
    lines: list[str] = [f"=== Optima Spec: {project_path} ===\n"]

    if spec["no_specs_found"]:
        lines.append("No spec files found in this project.\n")
        lines.append("To get started, create one of these files:")
        lines.append("  - trackpilot.yaml  (recommended — richest structure)")
        lines.append("  - CLAUDE.md        (already used by Claude Code)")
        lines.append("  - README.md        (works with ## Goals, ## Tech Stack headings)\n")
        lines.append("Ready-to-use trackpilot.yaml template:\n")
        lines.append(YAML_TEMPLATE)
        if spec["monorepo_subprojects"]:
            lines.append("\nMonorepo subfolders with spec files:")
            for sub in spec["monorepo_subprojects"]:
                lines.append(f"  - {sub}")
        return "\n".join(lines)

    if spec["sources"]:
        lines.append(f"Sources: {', '.join(spec['sources'])}\n")

    sections = spec.get("sections", {})
    displayed: set[str] = set()

    for key in DISPLAY_ORDER:
        if key in sections:
            displayed.add(key)
            lines.append(f"--- {key.replace('_', ' ').title()} ---")
            for entry in sections[key]:
                lines.append(f"[from {entry['source']}]")
                lines.append(entry["content"])
            lines.append("")

    for key, entries in sections.items():
        if key not in displayed and not key.startswith("_"):
            displayed.add(key)
            lines.append(f"--- {key.replace('_', ' ').title()} ---")
            for entry in entries:
                lines.append(f"[from {entry['source']}]")
                lines.append(entry["content"])
            lines.append("")

    for key, entries in sections.items():
        if key.startswith("_heading:"):
            heading = key[len("_heading:"):]
            lines.append(f"--- {heading} ---")
            for entry in entries:
                lines.append(f"[from {entry['source']}]")
                lines.append(entry["content"])
            lines.append("")

    for key in ("_preamble", "_raw"):
        if key in sections:
            for entry in sections[key]:
                lines.append(f"[from {entry['source']}]")
                lines.append(entry["content"])
                lines.append("")

    if "_truncation" in sections:
        for entry in sections["_truncation"]:
            lines.append(entry["content"])

    if spec["monorepo_subprojects"]:
        lines.append("\n--- Monorepo Subprojects ---")
        lines.append("Subfolders with their own spec files (use get_spec on each for details):")
        for sub in spec["monorepo_subprojects"]:
            lines.append(f"  - {sub}")
        lines.append("")

    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Live check — called by the VS Code extension on file save
# ---------------------------------------------------------------------------

def run_live_check(file_path: str, project_path: str) -> str:
    """
    Check a single source file against tech_stack.prohibited items in the spec.
    Returns JSON: {"violations": [...], "error": null}
    Each violation: {file, line, rule, evidence, severity}
    """
    _PROHIBITED_PATTERNS: dict[str, list[re.Pattern[str]]] = {
        "raw sql": [
            re.compile(r"cursor\.execute", re.I),
            re.compile(r"\.execute\s*\(\s*['\"]?\s*(SELECT|INSERT|UPDATE|DELETE)\b", re.I),
            re.compile(r"raw_connection", re.I),
        ],
        "class components": [
            re.compile(r"\bclass\s+\w+\s+extends\s+(React\.)?Component\b"),
        ],
        "inline styles": [
            re.compile(r'style\s*=\s*\{[^}]{0,300}\}'),
        ],
        "hardcoded credentials": [
            re.compile(r'(?:password|secret|api_key|apikey|token)\s*=\s*["\'][^"\']{4,}["\']', re.I),
        ],
        "floating point": [
            re.compile(r'\bfloat\s*\(', re.I),
        ],
        "redux": [
            re.compile(r"from\s+['\"]redux['\"]", re.I),
            re.compile(r"\b(?:useSelector|useDispatch|createSlice)\b"),
        ],
        "localstorage": [
            re.compile(r"\b(?:localStorage|sessionStorage)\s*\."),
        ],
    }

    try:
        proj = Path(project_path)

        prohibited: list[str] = []
        for fname in ("trackpilot.yaml", "trackpilot.yml"):
            yaml_path = proj / fname
            if yaml_path.exists():
                raw = _parse_yaml_file(yaml_path)
                if raw:
                    prohibited = raw.get("tech_stack", {}).get("prohibited") or []
                break

        if not prohibited:
            return json.dumps({"violations": [], "error": None})

        fp = Path(file_path)
        if not fp.exists():
            return json.dumps({"violations": [], "error": None})

        try:
            content = fp.read_text(encoding="utf-8", errors="replace")
        except OSError:
            return json.dumps({"violations": [], "error": None})

        lines = content.splitlines()
        violations: list[dict[str, Any]] = []

        for item in prohibited:
            item_lower = item.lower()
            matched_patterns: list[re.Pattern[str]] = []
            for key, patterns in _PROHIBITED_PATTERNS.items():
                if key in item_lower or any(word in item_lower for word in key.split()):
                    matched_patterns.extend(patterns)

            for line_num, line in enumerate(lines, 1):
                if matched_patterns:
                    for pat in matched_patterns:
                        if pat.search(line):
                            try:
                                rel = str(fp.relative_to(proj))
                            except ValueError:
                                rel = str(fp)
                            violations.append({
                                "file": rel,
                                "line": line_num,
                                "rule": item,
                                "evidence": line.strip()[:120],
                                "severity": "critical",
                            })
                            break
                else:
                    if item_lower in line.lower():
                        try:
                            rel = str(fp.relative_to(proj))
                        except ValueError:
                            rel = str(fp)
                        violations.append({
                            "file": rel,
                            "line": line_num,
                            "rule": item,
                            "evidence": line.strip()[:120],
                            "severity": "warning",
                        })
                if len(violations) >= 20:
                    break

        return json.dumps({"violations": violations, "error": None})

    except Exception as exc:
        return json.dumps({"violations": [], "error": str(exc)})


YAML_TEMPLATE = """\
project:
  name: ""
  description: ""
  status: "planning"  # planning / active / on-hold / complete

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
"""
