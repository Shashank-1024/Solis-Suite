"""
Optima Change Log: a local, append-only record of who changed which lines of which file.

Storage (everything under ~/.optima, or $OPTIMA_HOME when set, which tests use):
  changelog/config.json                  shared settings (burst window, retention, snapshot cap)
  changelog/<project-id>/log.jsonl       one JSON object per event, append-only
  changelog/<project-id>/log.lock        lock file shared by every writer (hook, MCP, CLI, VS Code)
  changelog/<project-id>/snapshots/      last known text of each tracked file (metadata diffs only)

The log never contains code: only paths, line numbers, counts and hashes.

Bursts: consecutive events by the same editor on the same file, each within `burst_seconds`
of the previous one, form one burst. Every event carries the burst id and the CUMULATIVE
change since the burst began (diff of the burst's base snapshot against the current text),
so readers show only the newest event of each burst. Writers decide whether to continue a
burst by reading the last line of the log under the lock, so the hook, the MCP server, the
CLI and the VS Code extension all merge into the same rows. vscode-extension/src/changelogCore.ts
implements the same protocol; tests/changelog_cases.json keeps the two in step.

Only the standard library is imported: the Claude Code hook runs this on every edit.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

EDITOR_USER = "User"
EDITOR_CLAUDE = "AI Agent (Claude Code)"
EDITOR_MCP = "AI Agent (via MCP)"
EDITOR_LIKELY = "AI Agent (likely)"
EDITORS = (EDITOR_USER, EDITOR_CLAUDE, EDITOR_MCP, EDITOR_LIKELY)

MAX_FILE_BYTES = 1024 * 1024
EXCLUDED_DIRS = frozenset({".git", "node_modules", "venv", ".venv", "dist", "build", "__pycache__"})
DEFAULT_CONFIG = {"burst_seconds": 30, "retention_days": 90, "snapshot_cap_mb": 200}
LOCK_STALE_SECONDS = 10.0
LOCK_TIMEOUT_SECONDS = 5.0
MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
EN_DASH = "\u2013"
MINUS = "\u2212"


# ---------------------------------------------------------------------------
# Paths, ids, registry, config
# ---------------------------------------------------------------------------

def optima_home() -> Path:
    env = os.environ.get("OPTIMA_HOME", "").strip()
    return Path(env) if env else Path.home() / ".optima"


def changelog_dir() -> Path:
    return optima_home() / "changelog"


def norm_path(p) -> str:
    """Absolute, forward slashes, no trailing slash, case-folded on Windows (matches normalizePath in TS)."""
    s = os.path.abspath(str(p)).replace("\\", "/")
    while len(s) > 1 and s.endswith("/") and not re.fullmatch(r"[A-Za-z]:/", s):
        s = s[:-1]
    s = re.sub(r"^([A-Za-z]:)/$", r"\1", s)
    return s.lower() if sys.platform == "win32" else s


def project_id(root) -> str:
    return hashlib.sha1(norm_path(root).encode("utf-8")).hexdigest()[:16]


def project_dir(root) -> Path:
    return changelog_dir() / project_id(root)


def snapshot_key(rel: str) -> str:
    key = rel.lower() if sys.platform == "win32" else rel
    return hashlib.sha1(key.encode("utf-8")).hexdigest()[:24]


def load_registry() -> dict:
    try:
        data = json.loads((optima_home() / "registry.json").read_text(encoding="utf-8"))
        projects = data.get("projects", {})
        return projects if isinstance(projects, dict) else {}
    except (OSError, ValueError):
        return {}


def is_tracked(entry: dict) -> bool:
    """Tracking is on unless the registry entry says change_tracking: false."""
    return entry.get("change_tracking", True) is not False


def find_project(file_path) -> tuple[str, Path, bool] | None:
    """(name, root, tracked) of the registered project containing file_path (deepest root wins)."""
    target = norm_path(file_path)
    best = None
    for name, entry in load_registry().items():
        if not isinstance(entry, dict) or not isinstance(entry.get("path"), str):
            continue
        root = norm_path(entry["path"])
        if target.startswith(root + "/") and (best is None or len(root) > len(best[3])):
            best = (name, Path(entry["path"]), is_tracked(entry), root)
    return best[:3] if best else None


def load_config() -> dict:
    cfg = dict(DEFAULT_CONFIG)
    try:
        data = json.loads((changelog_dir() / "config.json").read_text(encoding="utf-8"))
        for k in DEFAULT_CONFIG:
            if isinstance(data.get(k), (int, float)) and data[k] > 0:
                cfg[k] = data[k]
    except (OSError, ValueError):
        pass
    return cfg


def rel_path(root, file_path) -> str:
    return os.path.relpath(os.path.abspath(str(file_path)), os.path.abspath(str(root))).replace("\\", "/")


# ---------------------------------------------------------------------------
# .gitignore matching (same rules as GitIgnore in changelogCore.ts)
# ---------------------------------------------------------------------------

def _glob_to_regex(pat: str) -> str:
    out = []
    i, n = 0, len(pat)
    while i < n:
        c = pat[i]
        if c == "*":
            if pat.startswith("**", i):
                before_ok = i == 0 or pat[i - 1] == "/"
                after = i + 2
                if before_ok and after < n and pat[after] == "/":
                    out.append("(?:.*/)?")
                    i = after + 1
                    continue
                if before_ok and after == n:
                    out.append(".*")
                    i = after
                    continue
                out.append("[^/]*")
                i = after
                continue
            out.append("[^/]*")
        elif c == "?":
            out.append("[^/]")
        elif c == "[":
            j = pat.find("]", i + 2 if i + 1 < n and pat[i + 1] in "!^" else i + 1)
            if j == -1:
                out.append("\\[")
            else:
                body = pat[i + 1:j]
                if body[:1] in ("!", "^"):
                    body = "^" + body[1:]
                out.append("[" + body.replace("\\", "\\\\") + "]")
                i = j
        elif c == "\\" and i + 1 < n:
            i += 1
            out.append(re.escape(pat[i]))
        else:
            out.append(re.escape(c))
        i += 1
    return "".join(out)


def parse_gitignore(text: str) -> list[tuple[re.Pattern, bool, bool, bool]]:
    """Rules as (regex, negate, dir_only, anchored)."""
    rules = []
    for raw in text.splitlines():
        line = raw.rstrip("\r")
        if not line.strip() or line.startswith("#"):
            continue
        # Trailing spaces are ignored unless escaped.
        while line.endswith(" ") and not line.endswith("\\ "):
            line = line[:-1]
        negate = line.startswith("!")
        if negate:
            line = line[1:]
        if line.startswith(("\\#", "\\!")):
            line = line[1:]
        dir_only = line.endswith("/")
        if dir_only:
            line = line.rstrip("/")
        if not line:
            continue
        anchored = "/" in line
        if line.startswith("/"):
            line = line[1:]
        rules.append((re.compile(_glob_to_regex(line) + r"\Z", re.DOTALL), negate, dir_only, anchored))
    return rules


class GitIgnore:
    """Root .gitignore, .git/info/exclude and nested .gitignore files, cached by mtime."""

    def __init__(self, root) -> None:
        self.root = Path(root)
        self._cache: dict[str, tuple[float, list]] = {}

    def _rules_for_dir(self, rel_dir: str) -> list:
        files = [self.root / rel_dir / ".gitignore"] if rel_dir else [
            self.root / ".git" / "info" / "exclude", self.root / ".gitignore"]
        rules: list = []
        for f in files:
            key = str(f)
            try:
                mtime = f.stat().st_mtime
            except OSError:
                self._cache.pop(key, None)
                continue
            cached = self._cache.get(key)
            if cached is None or cached[0] != mtime:
                try:
                    cached = (mtime, parse_gitignore(f.read_text(encoding="utf-8", errors="replace")))
                except OSError:
                    continue
                self._cache[key] = cached
            rules.extend(cached[1])
        return rules

    def _match(self, sub: str, is_dir: bool) -> bool:
        parts = sub.split("/")
        ignored = False
        for depth in range(len(parts)):
            base_dir = "/".join(parts[:depth])
            rel = "/".join(parts[depth:])
            name = parts[-1]
            for rx, negate, dir_only, anchored in self._rules_for_dir(base_dir):
                if dir_only and not is_dir:
                    continue
                if rx.match(rel if anchored else name):
                    ignored = not negate
        return ignored

    def is_ignored(self, rel: str) -> bool:
        parts = rel.split("/")
        for i in range(1, len(parts) + 1):
            if self._match("/".join(parts[:i]), i < len(parts)):
                return True
        return False


_GITIGNORES: dict[str, GitIgnore] = {}


def exclusion_reason(root, rel: str) -> str | None:
    """Why a path inside a project must not be logged, or None. Size/binary are checked on content."""
    if rel.startswith("../") or rel == ".." or os.path.isabs(rel):
        return "outside project"
    parts = rel.split("/")
    for p in parts[:-1]:
        if p in EXCLUDED_DIRS:
            return f"excluded folder {p}"
    if parts[-1] in EXCLUDED_DIRS:
        return f"excluded folder {parts[-1]}"
    full = norm_path(Path(root) / rel)
    home = norm_path(optima_home())
    if full == home or full.startswith(home + "/"):
        return "inside ~/.optima"
    gi = _GITIGNORES.setdefault(norm_path(root), GitIgnore(root))
    if gi.is_ignored(rel):
        return "ignored by .gitignore"
    return None


def content_reason(data: bytes | None) -> str | None:
    if data is None:
        return None
    if len(data) > MAX_FILE_BYTES:
        return "larger than 1 MB"
    if b"\0" in data[:8000]:
        return "binary"
    return None


# ---------------------------------------------------------------------------
# Diff -> ranges (port of difflib.SequenceMatcher lives in changelogCore.ts)
# ---------------------------------------------------------------------------

def split_lines(text: str) -> list[str]:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    if not text:
        return []
    lines = text.split("\n")
    if lines[-1] == "":
        lines.pop()
    return lines


def to_text(data: bytes) -> str:
    return data.decode("utf-8", errors="replace")


def diff_ranges(old: list[str], new: list[str]) -> dict:
    """{ranges: [[start, end], ...] in post-change line numbers (1-based), added, removed}."""
    import difflib
    ranges: list[list[int]] = []
    added = removed = 0
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, old, new, autojunk=True).get_opcodes():
        if tag == "equal":
            continue
        if tag in ("replace", "insert"):
            added += j2 - j1
            ranges.append([j1 + 1, j2])
        if tag in ("replace", "delete"):
            removed += i2 - i1
            if tag == "delete" and new:
                at = max(1, min(j1 + 1, len(new)))
                ranges.append([at, at])
    return {"ranges": merge_ranges(ranges), "added": added, "removed": removed}


def merge_ranges(ranges: list[list[int]]) -> list[list[int]]:
    out: list[list[int]] = []
    for s, e in sorted(ranges):
        if out and s <= out[-1][1] + 1:
            out[-1][1] = max(out[-1][1], e)
        else:
            out.append([s, e])
    return out


def format_lines(entry: dict) -> str:
    change = entry.get("change", "modified")
    if change == "deleted":
        return "deleted"
    if change == "unknown":
        return "unknown"
    if change == "new":
        n = entry.get("line_count", entry.get("added", 0))
        if n <= 0:
            return "new (empty)"
        return "new (1)" if n == 1 else f"new (1{EN_DASH}{n})"
    parts = [str(s) if s == e else f"{s}{EN_DASH}{e}" for s, e in entry.get("ranges", [])]
    return ", ".join(parts) if parts else "-"


def format_plus_minus(entry: dict) -> str:
    if entry.get("change") == "unknown":
        return "?"
    return f"+{entry.get('added', 0)} {MINUS}{entry.get('removed', 0)}"


def format_local_time(iso: str) -> str:
    """'02 Dec 2026, 16:12' in local time."""
    try:
        dt = datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone()
    except ValueError:
        return iso
    return f"{dt.day:02d} {MONTHS[dt.month - 1]} {dt.year}, {dt.hour:02d}:{dt.minute:02d}"


# ---------------------------------------------------------------------------
# Lock, append, tail
# ---------------------------------------------------------------------------

class Lock:
    """Exclusive lock file created with O_EXCL. Same protocol as withLock() in changelogCore.ts."""

    def __init__(self, path: Path, timeout: float = LOCK_TIMEOUT_SECONDS) -> None:
        self.path = path
        self.timeout = timeout

    def __enter__(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        deadline = time.monotonic() + self.timeout
        delay = 0.002
        while True:
            try:
                fd = os.open(str(self.path), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                os.write(fd, f"{os.getpid()}".encode())
                os.close(fd)
                return self
            except FileExistsError:
                try:
                    if time.time() - self.path.stat().st_mtime > LOCK_STALE_SECONDS:
                        os.remove(str(self.path))
                        continue
                except OSError:
                    pass
            except PermissionError:
                pass  # Windows: the file is being deleted by another process
            if time.monotonic() > deadline:
                raise TimeoutError(f"Could not lock {self.path}")
            time.sleep(delay)
            delay = min(delay * 2, 0.025)

    def __exit__(self, *exc) -> None:
        for _ in range(20):
            try:
                os.remove(str(self.path))
                return
            except FileNotFoundError:
                return
            except PermissionError:
                time.sleep(0.002)


def _lock(pdir: Path) -> Lock:
    return Lock(pdir / "log.lock")


def read_last_entry(log_path: Path) -> dict | None:
    try:
        with open(log_path, "rb") as fh:
            fh.seek(0, os.SEEK_END)
            size = fh.tell()
            fh.seek(max(0, size - 65536))
            tail = fh.read()
    except OSError:
        return None
    for line in reversed(tail.splitlines()):
        line = line.strip()
        if line:
            try:
                return json.loads(line.decode("utf-8"))
            except ValueError:
                return None
    return None


def _append(log_path: Path, entry: dict) -> None:
    data = (json.dumps(entry, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
    with open(log_path, "ab") as fh:
        fh.write(data)


def read_entries(root) -> list[dict]:
    path = project_dir(root) / "log.jsonl"
    out = []
    try:
        with open(path, "rb") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    obj = json.loads(line.decode("utf-8"))
                except ValueError:
                    continue
                if isinstance(obj, dict):
                    out.append(obj)
    except OSError:
        pass
    return out


def _parse_ts(iso: str) -> float:
    try:
        return datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp()
    except (ValueError, AttributeError):
        return 0.0


def _iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


# ---------------------------------------------------------------------------
# Snapshots
# ---------------------------------------------------------------------------

def _snap_paths(pdir: Path, rel: str) -> tuple[Path, Path]:
    key = snapshot_key(rel)
    return pdir / "snapshots" / f"{key}.snap", pdir / "snapshots" / f"{key}.base"


def _read(p: Path) -> bytes | None:
    try:
        return p.read_bytes()
    except OSError:
        return None


def _write_atomic(p: Path, data: bytes) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(p.name + f".{os.getpid()}.tmp")
    tmp.write_bytes(data)
    os.replace(tmp, p)


def _remove(p: Path) -> None:
    try:
        p.unlink()
    except OSError:
        pass


def ensure_snapshot(file_path) -> bool:
    """Create the snapshot of a tracked file if none exists (PreToolUse hook). True if created."""
    proj = find_project(file_path)
    if not proj or not proj[2]:
        return False
    _name, root, _tracked = proj
    rel = rel_path(root, file_path)
    if exclusion_reason(root, rel):
        return False
    pdir = project_dir(root)
    snap, _base = _snap_paths(pdir, rel)
    if snap.exists():
        return False
    data = _read(Path(file_path))
    if data is None or content_reason(data):
        return False
    _write_atomic(snap, data)
    return True


# ---------------------------------------------------------------------------
# Recording
# ---------------------------------------------------------------------------

def record_change(root, rel: str, new_data: bytes | None, editor: str, confirmed: bool,
                  detail: str = "", session_id: str | None = None, is_new: bool = False,
                  now: float | None = None, config: dict | None = None) -> dict | None:
    """
    Record one change to `rel` (bytes after the change, or None if the file was deleted).
    Returns the appended entry, or None if nothing was logged (no line change, excluded).
    The protocol is mirrored by recordChange() in changelogCore.ts.
    """
    if editor not in EDITORS:
        raise ValueError(f"unknown editor {editor!r}")
    if exclusion_reason(root, rel) or content_reason(new_data):
        return None
    cfg = config or load_config()
    now = time.time() if now is None else now
    pdir = project_dir(root)
    log_path = pdir / "log.jsonl"
    snap, base = _snap_paths(pdir, rel)
    with _lock(pdir):
        last = read_last_entry(log_path)
        cont = bool(last and last.get("editor") == editor and last.get("file") == rel
                    and last.get("burst") and 0 <= now - _parse_ts(last.get("timestamp", "")) <= cfg["burst_seconds"])
        if cont:
            change = last.get("change", "modified")
            base_data = b"" if change == "new" else _read(base)
            if change not in ("new", "unknown") and base_data is None:
                change = "unknown"
            burst, started = last["burst"], last.get("started", last.get("timestamp"))
        else:
            if is_new:
                change, base_data = "new", b""
            else:
                base_data = _read(snap)
                change = "modified" if base_data is not None else "unknown"
            if base_data is not None and change == "modified":
                _write_atomic(base, base_data)
            else:
                _remove(base)
            burst, started = None, _iso(now)

        if new_data is None:
            old_lines = split_lines(to_text(base_data)) if base_data is not None else []
            change = "deleted"  # also when created and deleted within one burst
            result = {"ranges": [], "added": 0, "removed": len(old_lines)}
            line_count = 0
        else:
            new_lines = split_lines(to_text(new_data))
            line_count = len(new_lines)
            if change == "new":
                result = {"ranges": [[1, line_count]] if line_count else [], "added": line_count, "removed": 0}
            elif change == "unknown":
                result = {"ranges": [], "added": 0, "removed": 0}
            else:
                result = diff_ranges(split_lines(to_text(base_data)), new_lines)
                if not cont and not result["ranges"] and not result["removed"]:
                    _write_atomic(snap, new_data)  # e.g. line endings only
                    return None

        entry_id = uuid.uuid4().hex[:12]
        entry = {
            "id": entry_id,
            "burst": burst or entry_id,
            "editor": editor,
            "editor_detail": detail,
            "confirmed": bool(confirmed),
            "timestamp": _iso(now),
            "started": started,
            "file": rel,
            "change": change,
            "ranges": result["ranges"],
            "added": result["added"],
            "removed": result["removed"],
            "line_count": line_count,
            "content_hash": hashlib.sha256(new_data).hexdigest() if new_data is not None else None,
            "session_id": session_id,
        }
        _append(log_path, entry)
        if new_data is None:
            _remove(snap)
        else:
            _write_atomic(snap, new_data)
        return entry


def record_path(file_path, editor: str, confirmed: bool, detail: str = "", session_id: str | None = None,
                is_new: bool = False) -> dict | None:
    """Record the current state of file_path if it is in a registered, tracked project."""
    proj = find_project(file_path)
    if not proj or not proj[2]:
        return None
    _name, root, _tracked = proj
    rel = rel_path(root, file_path)
    if exclusion_reason(root, rel):
        return None
    p = Path(file_path)
    data = _read(p) if p.exists() else None
    return record_change(root, rel, data, editor, confirmed, detail, session_id, is_new=is_new)


# ---------------------------------------------------------------------------
# Reading, grouping, querying
# ---------------------------------------------------------------------------

def group_bursts(entries: list[dict]) -> list[dict]:
    """Newest event per burst (each carries the cumulative change), newest first. Reverted bursts dropped."""
    latest: dict[str, dict] = {}
    for e in entries:
        latest[e.get("burst") or e.get("id")] = e
    rows = [e for e in latest.values()
            if not (e.get("change") == "modified" and not e.get("ranges") and not e.get("removed"))]
    rows.sort(key=lambda e: e.get("timestamp", ""), reverse=True)
    return rows


def _parse_when(text: str, end: bool) -> float | None:
    text = (text or "").strip().lower()
    if not text:
        return None
    now = datetime.now().astimezone()
    if text in ("today", "yesterday"):
        day = now.replace(hour=0, minute=0, second=0, microsecond=0)
        if text == "yesterday":
            day -= timedelta(days=1)
        return (day + timedelta(days=1)).timestamp() if end else day.timestamp()
    m = re.fullmatch(r"(\d+)\s*([dhm])", text)
    if m:
        n, unit = int(m.group(1)), m.group(2)
        delta = {"d": timedelta(days=n), "h": timedelta(hours=n), "m": timedelta(minutes=n)}[unit]
        return (now - delta).timestamp()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        day = datetime.fromisoformat(text).astimezone()
        return (day + timedelta(days=1)).timestamp() if end else day.timestamp()
    try:
        dt = datetime.fromisoformat(text.upper().replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.astimezone()
        return dt.timestamp()
    except ValueError:
        raise ValueError(f"Could not read the date {text!r}. Use YYYY-MM-DD, an ISO time, today, yesterday, or e.g. 7d / 12h.")


def editor_matches(entry: dict, wanted: str) -> bool:
    w = (wanted or "").strip().lower()
    if not w:
        return True
    ed = entry.get("editor", "")
    if w in ("user", "human"):
        return ed == EDITOR_USER
    if w in ("ai", "agent", "ai agent"):
        return ed != EDITOR_USER
    if w == "likely":
        return ed == EDITOR_LIKELY
    if w == "confirmed":
        return ed in (EDITOR_CLAUDE, EDITOR_MCP)
    if w in ("claude", "claude code"):
        return ed == EDITOR_CLAUDE
    if w == "mcp":
        return ed == EDITOR_MCP
    return w in ed.lower()


def query(root, editor: str = "", file: str = "", since: str = "", until: str = "") -> list[dict]:
    rows = group_bursts(read_entries(root))
    t0, t1 = _parse_when(since, False), _parse_when(until, True)
    f = (file or "").strip().lower().replace("\\", "/")
    out = []
    for e in rows:
        ts = _parse_ts(e.get("timestamp", ""))
        if t0 is not None and ts < t0:
            continue
        if t1 is not None and ts >= t1:
            continue
        if f and f not in e.get("file", "").lower():
            continue
        if not editor_matches(e, editor):
            continue
        out.append(e)
    return out


def summary_line(rows: list[dict]) -> str:
    user = sum(1 for e in rows if e.get("editor") == EDITOR_USER)
    ai = [e for e in rows if e.get("editor") != EDITOR_USER]
    likely = sum(1 for e in ai if e.get("editor") == EDITOR_LIKELY)
    return (f"User: {user} change{'s' if user != 1 else ''}, AI Agent: {len(ai)} "
            f"({len(ai) - likely} confirmed, {likely} likely)")


def _cell(s: str) -> str:
    return str(s).replace("|", "\\|").replace("\n", " ")


def format_table(rows: list[dict]) -> str:
    lines = ["| Sr. no. | Editor | Date & time | File | Lines | Lines +/\u2212 |", "|---|---|---|---|---|---|"]
    for i, e in enumerate(rows, 1):
        lines.append("| " + " | ".join(_cell(x) for x in (
            i, e.get("editor", ""), format_local_time(e.get("timestamp", "")), e.get("file", ""),
            format_lines(e), format_plus_minus(e))) + " |")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Maintenance
# ---------------------------------------------------------------------------

def compact(root, retention_days: float | None = None, now: float | None = None) -> dict:
    """Drop entries older than the retention period and superseded burst events. Atomic rewrite."""
    days = retention_days if retention_days is not None else load_config()["retention_days"]
    now = time.time() if now is None else now
    cutoff = now - days * 86400
    pdir = project_dir(root)
    log_path = pdir / "log.jsonl"
    if not log_path.exists():
        return {"kept": 0, "dropped": 0}
    with _lock(pdir):
        entries = read_entries(root)
        last_of_burst = {}
        for idx, e in enumerate(entries):
            last_of_burst[e.get("burst") or e.get("id")] = idx
        keep = [e for idx, e in enumerate(entries)
                if _parse_ts(e.get("timestamp", "")) >= cutoff and last_of_burst[e.get("burst") or e.get("id")] == idx]
        if len(keep) != len(entries):
            tmp = log_path.with_name(f"log.jsonl.{os.getpid()}.tmp")
            tmp.write_bytes("".join(json.dumps(e, ensure_ascii=False, separators=(",", ":")) + "\n"
                                    for e in keep).encode("utf-8"))
            os.replace(tmp, log_path)
    return {"kept": len(keep), "dropped": len(entries) - len(keep)}


def enforce_snapshot_cap(root=None, cap_mb: float | None = None) -> int:
    """Evict least recently written snapshots across all projects until under the cap. Returns bytes freed."""
    cap = (cap_mb if cap_mb is not None else load_config()["snapshot_cap_mb"]) * 1024 * 1024
    files = []
    for p in changelog_dir().glob("*/snapshots/*.snap"):
        try:
            st = p.stat()
            files.append((st.st_mtime, st.st_size, p))
        except OSError:
            pass
    total = sum(f[1] for f in files)
    freed = 0
    for _mtime, size, p in sorted(files):
        if total <= cap:
            break
        _remove(p)
        total -= size
        freed += size
    return freed


def clear(root) -> None:
    import shutil
    pdir = project_dir(root)
    if not pdir.exists():
        return
    with _lock(pdir):
        _remove(pdir / "log.jsonl")
        shutil.rmtree(pdir / "snapshots", ignore_errors=True)


# ---------------------------------------------------------------------------
# Claude Code hook installation (settings.json merge)
# ---------------------------------------------------------------------------

HOOK_MARKER = "claude_change_hook.py"
HOOK_MATCHER = "Edit|Write|MultiEdit|NotebookEdit"


def hook_command(optima_root) -> dict:
    root = Path(optima_root)
    py = root / "venv" / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")
    if not py.exists():
        py = Path(sys.executable)
    script = (root / "hooks" / HOOK_MARKER).as_posix()
    return {"python": py.as_posix(), "script": script}


def _hook_entry(cmd: dict, mode: str) -> dict:
    # Exec form (command + args, no shell): no quoting problems on Windows paths.
    return {"matcher": HOOK_MATCHER,
            "hooks": [{"type": "command", "command": cmd["python"], "args": ["-I", "-S", cmd["script"], mode],
                       "timeout": 10}]}


def _is_optima_group(group) -> bool:
    if not isinstance(group, dict):
        return False
    for h in group.get("hooks") or []:
        if isinstance(h, dict) and HOOK_MARKER in json.dumps(h):
            return True
    return False


def _detect_indent(text: str):
    for line in text.splitlines()[1:]:
        stripped = line.lstrip(" \t")
        if stripped and len(stripped) != len(line):
            ws = line[:len(line) - len(stripped)]
            return "\t" if ws.startswith("\t") else len(ws)
    return 2


def _load_settings(path: Path) -> tuple[dict, str | None]:
    if not path.exists():
        return {}, None
    text = path.read_text(encoding="utf-8")
    if not text.strip():
        return {}, text
    data = json.loads(text)
    if not isinstance(data, dict):
        raise ValueError(f"{path} does not contain a JSON object")
    return data, text


def _save_settings(path: Path, data: dict, original: str | None) -> None:
    indent = _detect_indent(original) if original else 2
    text = json.dumps(data, indent=indent, ensure_ascii=False)
    if original is None or original.endswith("\n"):
        text += "\n"
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".optima.tmp")
    tmp.write_text(text, encoding="utf-8", newline="")
    os.replace(tmp, path)


def _backup(path: Path) -> Path | None:
    if not path.exists():
        return None
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    dest = path.with_name(f"{path.name}.optima-backup-{stamp}")
    dest.write_bytes(path.read_bytes())
    return dest


def install_hook(settings_path: Path, optima_root) -> dict:
    """Merge Optima's PreToolUse + PostToolUse entries into a Claude Code settings file. Idempotent."""
    data, original = _load_settings(settings_path)
    backup = None
    hooks = data.get("hooks")
    if hooks is None:
        hooks = data["hooks"] = {}
    if not isinstance(hooks, dict):
        raise ValueError(f'"hooks" in {settings_path} is not an object; not changing it')
    cmd = hook_command(optima_root)
    already = True
    for event, mode in (("PreToolUse", "pre"), ("PostToolUse", "post")):
        groups = hooks.get(event)
        if groups is None:
            groups = hooks[event] = []
        if not isinstance(groups, list):
            raise ValueError(f'"hooks.{event}" in {settings_path} is not a list; not changing it')
        wanted = _hook_entry(cmd, mode)
        ours = [g for g in groups if _is_optima_group(g)]
        if ours == [wanted]:
            continue
        already = False
        groups[:] = [g for g in groups if not _is_optima_group(g)] + [wanted]
    if not already:
        backup = _backup(settings_path)  # only when the file really changes
        _save_settings(settings_path, data, original)
    return {"changed": not already, "backup": str(backup) if backup else None, "settings": str(settings_path)}


def uninstall_hook(settings_path: Path) -> dict:
    """Remove only Optima's entries (and containers left empty by that). Other hooks are kept."""
    if not settings_path.exists():
        return {"changed": False, "backup": None, "settings": str(settings_path)}
    data, original = _load_settings(settings_path)
    hooks = data.get("hooks")
    if not isinstance(hooks, dict):
        return {"changed": False, "backup": None, "settings": str(settings_path)}
    changed = False
    for event in list(hooks):
        groups = hooks[event]
        if not isinstance(groups, list):
            continue
        kept = [g for g in groups if not _is_optima_group(g)]
        if len(kept) != len(groups):
            changed = True
            if kept:
                hooks[event] = kept
            else:
                del hooks[event]
    if not changed:
        return {"changed": False, "backup": None, "settings": str(settings_path)}
    if not hooks:
        del data["hooks"]
    backup = _backup(settings_path)
    _save_settings(settings_path, data, original)
    return {"changed": True, "backup": str(backup) if backup else None, "settings": str(settings_path)}


def hook_installed(settings_path: Path) -> bool:
    try:
        data, _ = _load_settings(settings_path)
    except (OSError, ValueError):
        return False
    hooks = data.get("hooks") if isinstance(data, dict) else None
    if not isinstance(hooks, dict):
        return False
    groups = hooks.get("PostToolUse")
    return isinstance(groups, list) and any(_is_optima_group(g) for g in groups)
