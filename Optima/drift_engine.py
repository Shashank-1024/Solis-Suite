"""
Drift detection engine for Optima v0.5.

Provides AI-powered analysis of code changes against project specs using the Groq API.
Reads git state from .git files directly — no subprocess. Stores drift events in a
persistent JSON log at ~/.optima/drift_log.json.

This module is a helper; all MCP-facing tools live in server.py.
"""

import json
import logging
import os
import re
import time
import uuid
from datetime import datetime, timedelta
from pathlib import Path

log = logging.getLogger("optima.drift")

DRIFT_LOG_FILE = Path.home() / ".optima" / "drift_log.json"

_SOURCE_EXTENSIONS = frozenset({
    ".py", ".js", ".ts", ".jsx", ".tsx", ".java", ".go", ".rs",
    ".rb", ".php", ".cs", ".cpp", ".h",
})

_SCAN_SKIP_DIRS = frozenset({
    "node_modules", "venv", ".venv", "__pycache__", ".git",
    "dist", "build", ".next", "migrations",
})


# ---------------------------------------------------------------------------
# Drift log helpers
# ---------------------------------------------------------------------------

def _load_drift_log() -> dict:
    if DRIFT_LOG_FILE.exists():
        try:
            data = json.loads(DRIFT_LOG_FILE.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {"events": []}
        except Exception:
            pass
    return {"events": []}


def _save_drift_log(log_data: dict) -> None:
    DRIFT_LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    DRIFT_LOG_FILE.write_text(
        json.dumps(log_data, indent=2, default=str),
        encoding="utf-8",
    )


def _ensure_drift_log() -> None:
    """Create the drift log file if it does not exist."""
    if not DRIFT_LOG_FILE.exists():
        _save_drift_log({"events": []})


# ---------------------------------------------------------------------------
# Git state reading (no subprocess)
# ---------------------------------------------------------------------------

def get_recent_commits(project_path: Path, n: int = 1) -> list[dict]:
    """
    Read the N most recent commits from .git/logs/HEAD.
    Returns a list of dicts with keys: hash, short_hash, message.
    """
    commits: list[dict] = []
    head_log = project_path / ".git" / "logs" / "HEAD"
    if not head_log.exists():
        return commits

    try:
        raw_lines = head_log.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return commits

    commit_lines = [
        ln for ln in raw_lines
        if "\t" in ln and re.search(r"\tcommit", ln)
    ]
    if not commit_lines:
        return commits

    selected = commit_lines[-n:]
    selected.reverse()

    for line in selected:
        try:
            before_tab, reflog_msg = line.split("\t", 1)
            tokens = before_tab.split()
            if len(tokens) < 2:
                continue
            commit_hash = tokens[1]
            msg = reflog_msg
            colon_pos = reflog_msg.find(":")
            if colon_pos != -1:
                msg = reflog_msg[colon_pos + 1:].strip()
            commits.append({
                "hash": commit_hash,
                "short_hash": commit_hash[:7],
                "message": msg,
            })
        except Exception:
            continue

    # For the most recent commit, read COMMIT_EDITMSG for the full message
    if commits:
        editmsg_path = project_path / ".git" / "COMMIT_EDITMSG"
        if editmsg_path.exists():
            try:
                full_msg = editmsg_path.read_text(encoding="utf-8", errors="replace").strip()
                commits[0]["message"] = full_msg
            except OSError:
                pass

    return commits


def get_diff_text(project_path: Path, commits: int = 1) -> tuple[list[dict], str]:
    """
    Build a proxy diff text for recent commits.

    Since reading git objects (zlib-compressed binary) is complex, this uses
    recently modified source files as a proxy for what changed. Run detect_drift
    immediately after committing for best results.

    Returns (commit_list, diff_text).
    """
    commit_list = get_recent_commits(project_path, commits)

    lines: list[str] = []
    if commit_list:
        for c in commit_list:
            msg_first_line = c["message"].splitlines()[0] if c["message"] else ""
            lines.append(f"Commit: {c['short_hash']} — {msg_first_line}")
        lines.append("")

    lines.append("Recently modified source files (proxy for last commit changes):")

    deadline = time.time() - 600  # files modified in last 10 minutes
    recent_files: list[Path] = []

    def _collect(directory: Path) -> None:
        try:
            for item in directory.iterdir():
                if item.is_dir():
                    if item.name in _SCAN_SKIP_DIRS or item.name.startswith("."):
                        continue
                    _collect(item)
                elif item.is_file() and item.suffix.lower() in _SOURCE_EXTENSIONS:
                    try:
                        if item.stat().st_mtime >= deadline:
                            recent_files.append(item)
                    except OSError:
                        pass
        except PermissionError:
            pass

    _collect(project_path)

    if recent_files:
        for f in recent_files[:20]:
            try:
                rel = str(f.relative_to(project_path))
            except ValueError:
                rel = str(f)
            lines.append(f"\n--- {rel} ---")
            try:
                content = f.read_text(encoding="utf-8", errors="replace")
                for line in content.splitlines()[:50]:
                    lines.append(line)
                total_lines = len(content.splitlines())
                if total_lines > 50:
                    lines.append(f"... ({total_lines - 50} more lines)")
            except OSError:
                lines.append("(could not read file)")
    else:
        lines.append("  (no recently modified source files found in last 10 minutes)")
        lines.append("  Note: Run detect_drift immediately after committing for best results.")

    return commit_list, "\n".join(lines)


# ---------------------------------------------------------------------------
# Groq AI analysis
# ---------------------------------------------------------------------------

def analyze_drift(diff_text: str, spec_text: str, project_name: str) -> dict:
    """Call Groq API to analyze whether code changes violate the project spec.

    Raises groq_client.GroqCallError with a user-facing message on API failure,
    truncation, or an unparseable answer.
    """
    from groq_client import GroqCallError, complete, get_model

    prompt = f"""You are a code review assistant checking whether recent code changes comply with a project spec.

PROJECT SPEC:
{spec_text}

RECENT CODE CHANGES:
{diff_text}

Analyze whether the code changes violate any constraints in the spec. Return a JSON response with this exact structure:
{{
  "has_drift": true or false,
  "severity": "none" or "info" or "warning" or "critical",
  "violations": [
    {{
      "rule": "the spec rule that was violated",
      "evidence": "the specific code that violated it",
      "severity": "info or warning or critical",
      "suggestion": "how to fix it"
    }}
  ],
  "summary": "one sentence summary of findings"
}}

Severity guide:
- critical: direct violation of a hard constraint (prohibited technology used, hard-delete performed when spec says archive only, wrong database used)
- warning: deviation from conventions or architecture decisions
- info: minor style or naming issue worth noting
- none: no violations found

Return only valid JSON. No explanation text outside the JSON."""

    # JSON mode guarantees syntactically valid JSON; reasoning_effort=low keeps
    # latency down. The budget covers reasoning tokens + the JSON answer.
    raw = complete(
        [{"role": "user", "content": prompt}],
        max_completion_tokens=4000,
        temperature=0,
        reasoning_effort="low",
        response_format={"type": "json_object"},
    )
    if raw.startswith("```"):
        raw = raw.split("```")[1]
        if raw.startswith("json"):
            raw = raw[4:]
    try:
        result = json.loads(raw.strip())
    except json.JSONDecodeError:
        raise GroqCallError(
            f"Groq model '{get_model()}' returned a drift analysis that was not valid JSON. Try again."
        ) from None
    if not isinstance(result, dict):
        raise GroqCallError(f"Groq model '{get_model()}' returned an unexpected drift analysis shape. Try again.")
    return result


# ---------------------------------------------------------------------------
# Drift event persistence
# ---------------------------------------------------------------------------

def save_drift_event(project: str, commit_info: dict, analysis: dict) -> str:
    """Save a drift analysis result to the drift log. Returns the event ID."""
    _ensure_drift_log()
    log_data = _load_drift_log()

    event_id = str(uuid.uuid4())[:8]
    event = {
        "id": event_id,
        "project": project,
        "timestamp": datetime.now().isoformat(),
        "commit_hash": commit_info.get("short_hash", "unknown"),
        "commit_message": commit_info.get("message", "unknown"),
        "severity": analysis.get("severity", "none"),
        "violations": analysis.get("violations", []),
        "summary": analysis.get("summary", ""),
        "resolved": False,
        "resolution_note": "",
    }

    log_data["events"].append(event)
    _save_drift_log(log_data)
    log.info("Drift event saved: id=%s project=%s severity=%s", event_id, project, event["severity"])
    return event_id


def get_project_drift_events(project: str, limit: int = 10) -> list:
    """Get drift events for a project, most recent first."""
    _ensure_drift_log()
    log_data = _load_drift_log()
    events = log_data.get("events", [])
    project_events = [e for e in events if e.get("project", "").lower() == project.lower()]
    project_events.sort(key=lambda e: e.get("timestamp", ""), reverse=True)
    return project_events[:limit]


def get_unresolved_recent_events(project: str, days: int = 7) -> list:
    """Get unresolved drift events from the last N days for a project."""
    _ensure_drift_log()
    log_data = _load_drift_log()
    events = log_data.get("events", [])
    cutoff = (datetime.now() - timedelta(days=days)).isoformat()
    return [
        e for e in events
        if e.get("project", "").lower() == project.lower()
        and not e.get("resolved", False)
        and e.get("timestamp", "") >= cutoff
    ]


def mark_event_resolved(event_id_or_hash: str, project: str, note: str = "") -> tuple[bool, dict | None]:
    """
    Mark a drift event as resolved. Matches by event ID or commit hash prefix.
    Returns (success, event_dict_or_None).
    """
    _ensure_drift_log()
    log_data = _load_drift_log()
    events = log_data.get("events", [])

    search = event_id_or_hash.lower()
    matched: dict | None = None
    for e in events:
        if e.get("project", "").lower() != project.lower():
            continue
        if e.get("id", "").lower() == search:
            matched = e
            break
        if e.get("commit_hash", "").lower().startswith(search):
            matched = e
            break

    if matched is None:
        return False, None

    matched["resolved"] = True
    matched["resolution_note"] = note
    _save_drift_log(log_data)
    log.info("Drift event resolved: id=%s project=%s", matched.get("id"), project)
    return True, matched
