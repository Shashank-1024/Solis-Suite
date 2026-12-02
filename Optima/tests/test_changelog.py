"""
Tests for changelog.py and hooks/claude_change_hook.py.

Shared cases (diff -> ranges, line splitting, formatting, .gitignore) live in
tests/changelog_cases.json and are also run by vscode-extension/src/test/changelog.test.ts.
Every test runs against a temporary OPTIMA_HOME, never the real ~/.optima.

Run:  python tests/test_changelog.py      (or: pytest tests/test_changelog.py)
"""
from __future__ import annotations

import json
import multiprocessing
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import changelog as cl  # noqa: E402

CASES = json.loads((ROOT / "tests" / "changelog_cases.json").read_text(encoding="utf-8"))


class Sandbox:
    """Temporary OPTIMA_HOME with one registered project."""

    def __init__(self, tracked: bool = True) -> None:
        self.dir = Path(tempfile.mkdtemp(prefix="optima_cl_"))
        self.home = self.dir / "home"
        self.proj = self.dir / "proj"
        self.proj.mkdir(parents=True)
        self.home.mkdir()
        self._old = os.environ.get("OPTIMA_HOME")
        os.environ["OPTIMA_HOME"] = str(self.home)
        entry = {"path": str(self.proj)}
        if not tracked:
            entry["change_tracking"] = False
        (self.home / "registry.json").write_text(json.dumps({"projects": {"Proj": entry}}), encoding="utf-8")
        cl._GITIGNORES.clear()

    def write(self, rel: str, text: str) -> Path:
        p = self.proj / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(text.encode("utf-8"))
        return p

    def close(self) -> None:
        if self._old is None:
            os.environ.pop("OPTIMA_HOME", None)
        else:
            os.environ["OPTIMA_HOME"] = self._old
        shutil.rmtree(self.dir, ignore_errors=True)


def lines(n: int, prefix: str = "line") -> str:
    return "".join(f"{prefix} {i}\n" for i in range(1, n + 1))


# --- shared cases -------------------------------------------------------------

def test_shared_diff_cases():
    for c in CASES["diff"]:
        r = cl.diff_ranges(c["old"], c["new"])
        assert r["ranges"] == c["ranges"], (c["name"], r)
        assert (r["added"], r["removed"]) == (c["added"], c["removed"]), (c["name"], r)
        e = {"change": "modified", **r}
        assert cl.format_lines(e) == c["lines"], c["name"]
        assert cl.format_plus_minus(e) == c["plus_minus"], c["name"]


def test_shared_split_and_format():
    for text, want in CASES["split_lines"]:
        assert cl.split_lines(text) == want, repr(text)
    for entry, want_lines, want_pm in CASES["format"]:
        assert cl.format_lines(entry) == want_lines, entry
        assert cl.format_plus_minus(entry) == want_pm, entry


def test_shared_gitignore_cases():
    for case in CASES["gitignore"]:
        d = Path(tempfile.mkdtemp())
        try:
            for rel, text in case["files"].items():
                p = d / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(text, encoding="utf-8")
            gi = cl.GitIgnore(d)
            for path, want in case["checks"]:
                assert gi.is_ignored(path) is want, (case["name"], path, want)
        finally:
            shutil.rmtree(d, ignore_errors=True)


# --- exclusions ------------------------------------------------------------------

def test_exclusions():
    sb = Sandbox()
    try:
        sb.write(".gitignore", "*.secret\nout/\n")
        for rel in (".git/config", "node_modules/a/b.js", "venv/x.py", ".venv/x.py", "dist/a.js",
                    "build/a.js", "src/__pycache__/m.pyc", "key.secret", "out/a.txt"):
            assert cl.exclusion_reason(sb.proj, rel), rel
        assert cl.exclusion_reason(sb.proj, "src/main.py") is None
        assert cl.content_reason(b"x" * (cl.MAX_FILE_BYTES + 1)) == "larger than 1 MB"
        assert cl.content_reason(b"abc\0def") == "binary"
        assert cl.content_reason(b"plain text\n") is None
        # Excluded / binary / big files are never recorded.
        sb.write("out/a.txt", "x\n")
        assert cl.record_path(sb.proj / "out/a.txt", cl.EDITOR_USER, True) is None
        big = sb.proj / "big.txt"
        big.write_bytes(b"a\n" * (cl.MAX_FILE_BYTES // 2 + 1))
        assert cl.record_path(big, cl.EDITOR_USER, True) is None
        assert cl.read_entries(sb.proj) == []
    finally:
        sb.close()


def test_optima_home_never_logged():
    sb = Sandbox()
    try:
        # Register a project that contains OPTIMA_HOME itself (e.g. the user's home folder).
        reg = {"projects": {"Home": {"path": str(sb.dir)}}}
        (sb.home / "registry.json").write_text(json.dumps(reg), encoding="utf-8")
        f = sb.home / "notes.txt"
        f.write_text("x\n", encoding="utf-8")
        assert cl.exclusion_reason(sb.dir, "home/notes.txt") == "inside ~/.optima"
        assert cl.record_path(f, cl.EDITOR_USER, True) is None
    finally:
        sb.close()


def test_untracked_project_not_logged():
    sb = Sandbox(tracked=False)
    try:
        f = sb.write("a.py", "x\n")
        assert cl.ensure_snapshot(f) is False
        assert cl.record_path(f, cl.EDITOR_CLAUDE, True) is None
        assert not (cl.project_dir(sb.proj) / "log.jsonl").exists()
    finally:
        sb.close()


# --- recording and bursts ------------------------------------------------------------

def test_burst_grouping_fake_clock():
    sb = Sandbox()
    try:
        cfg = {"burst_seconds": 30, "retention_days": 90, "snapshot_cap_mb": 200}
        t = 1_800_000_000.0
        rec = lambda rel, text, ed, dt, **kw: cl.record_change(  # noqa: E731
            sb.proj, rel, text.encode(), ed, ed != cl.EDITOR_LIKELY, now=t + dt, config=cfg, **kw)
        base = lines(20)
        sb.write("a.py", base)
        assert cl.ensure_snapshot(sb.proj / "a.py")
        a1 = base.replace("line 3\n", "line 3 edited\n")
        rec("a.py", a1, cl.EDITOR_USER, 0)
        a2 = a1.replace("line 10\n", "line 10 edited\n")
        rec("a.py", a2, cl.EDITOR_USER, 20)          # 20 s later: same burst
        a3 = a2.replace("line 15\n", "line 15 edited\n")
        rec("a.py", a3, cl.EDITOR_USER, 45)          # 25 s after the last: still the same burst
        a4 = a3.replace("line 1\n", "line 1 edited\n")
        rec("a.py", a4, cl.EDITOR_USER, 80)          # 35 s gap: new burst
        a5 = a4.replace("line 2\n", "line 2 by ai\n")
        rec("a.py", a5, cl.EDITOR_CLAUDE, 82)        # editor change: new burst
        sb.write("b.py", "")
        rec("b.py", "x\ny\n", cl.EDITOR_CLAUDE, 83, is_new=True)   # file switch: new burst
        a6 = a5.replace("line 4\n", "line 4 by ai\n")
        rec("a.py", a6, cl.EDITOR_CLAUDE, 84)        # back to a.py: new burst again
        rows = cl.group_bursts(cl.read_entries(sb.proj))
        got = [(r["editor"], r["file"], cl.format_lines(r), cl.format_plus_minus(r)) for r in rows]
        assert got == [
            (cl.EDITOR_CLAUDE, "a.py", "4", "+1 −1"),
            (cl.EDITOR_CLAUDE, "b.py", "new (1–2)", "+2 −0"),
            (cl.EDITOR_CLAUDE, "a.py", "2", "+1 −1"),
            (cl.EDITOR_USER, "a.py", "1", "+1 −1"),
            (cl.EDITOR_USER, "a.py", "3, 10, 15", "+3 −3"),
        ], got
        assert len(cl.read_entries(sb.proj)) == 7  # raw events stay append-only
        # Bursts keep their start time; the row time is the latest event.
        first_burst = rows[-1]
        assert first_burst["started"] < first_burst["timestamp"]
    finally:
        sb.close()


def test_unknown_new_deleted_and_noop():
    sb = Sandbox()
    try:
        f = sb.write("u.py", "a\nb\n")
        e = cl.record_path(f, cl.EDITOR_USER, True)          # no snapshot yet
        assert e["change"] == "unknown" and cl.format_lines(e) == "unknown"
        sb.write("u.py", "a\nb\nc\n")
        time.sleep(0.01)
        # After "unknown" the snapshot exists; a later burst gets real ranges.
        e2 = cl.record_change(sb.proj, "u.py", b"a\nb\nc\n", cl.EDITOR_CLAUDE, True)
        assert cl.format_lines(e2) == "3"
        # Same content again (e.g. line endings only): nothing logged.
        assert cl.record_change(sb.proj, "u.py", b"a\r\nb\r\nc\r\n", cl.EDITOR_USER, True) is None
        f.unlink()
        e3 = cl.record_path(f, cl.EDITOR_USER, True)
        assert e3["change"] == "deleted" and e3["removed"] == 3 and e3["content_hash"] is None
        # Log stores metadata only: no file content anywhere in it.
        raw = (cl.project_dir(sb.proj) / "log.jsonl").read_text(encoding="utf-8")
        assert '"a\\nb' not in raw and "\"c\"" not in raw
    finally:
        sb.close()


def test_reverted_burst_hidden():
    sb = Sandbox()
    try:
        sb.write("r.py", "a\nb\n")
        cl.ensure_snapshot(sb.proj / "r.py")
        cl.record_change(sb.proj, "r.py", b"a\nX\n", cl.EDITOR_USER, True)
        cl.record_change(sb.proj, "r.py", b"a\nb\n", cl.EDITOR_USER, True)  # undo within the burst
        assert cl.group_bursts(cl.read_entries(sb.proj)) == []
    finally:
        sb.close()


def test_query_filters_and_table():
    sb = Sandbox()
    try:
        cfg = {"burst_seconds": 30, "retention_days": 90, "snapshot_cap_mb": 200}
        now = time.time()
        for i, (ed, rel) in enumerate([(cl.EDITOR_USER, "src/a.py"), (cl.EDITOR_CLAUDE, "src/b.py"),
                                       (cl.EDITOR_LIKELY, "docs/c.md"), (cl.EDITOR_MCP, "trackpilot.yaml")]):
            sb.write(rel, "x\n")
            cl.ensure_snapshot(sb.proj / rel)
            cl.record_change(sb.proj, rel, b"x\ny\n", ed, ed != cl.EDITOR_LIKELY, now=now - 3600 + i * 60, config=cfg)
        assert len(cl.query(sb.proj)) == 4
        assert [r["file"] for r in cl.query(sb.proj, editor="user")] == ["src/a.py"]
        assert len(cl.query(sb.proj, editor="ai")) == 3
        assert [r["file"] for r in cl.query(sb.proj, editor="likely")] == ["docs/c.md"]
        assert len(cl.query(sb.proj, editor="confirmed")) == 2
        assert len(cl.query(sb.proj, file="SRC/")) == 2
        assert len(cl.query(sb.proj, since="today")) == 4 or time.localtime().tm_hour == 0
        assert cl.query(sb.proj, until="2000-01-01") == []
        assert cl.summary_line(cl.query(sb.proj)) == "User: 1 change, AI Agent: 3 (2 confirmed, 1 likely)"
        table = cl.format_table(cl.query(sb.proj))
        assert table.splitlines()[0] == "| Sr. no. | Editor | Date & time | File | Lines | Lines +/− |"
        assert "| 1 | AI Agent (via MCP) |" in table  # newest first
    finally:
        sb.close()


# --- concurrency and maintenance ------------------------------------------------------

def _append_worker(home: str, proj: str, worker: int, count: int) -> None:
    os.environ["OPTIMA_HOME"] = home
    import changelog as c2
    ed = c2.EDITORS[worker % 4]
    for i in range(count):
        rel = f"w{worker}.txt"
        c2.record_change(proj, rel, f"{worker}\n{i}\n".encode(), ed, True, is_new=(i == 0))


def test_concurrent_appends():
    sb = Sandbox()
    try:
        workers, count = 6, 25
        ctx = multiprocessing.get_context("spawn")
        procs = [ctx.Process(target=_append_worker, args=(str(sb.home), str(sb.proj), w, count)) for w in range(workers)]
        for p in procs:
            p.start()
        for p in procs:
            p.join(60)
            assert p.exitcode == 0
        raw = (cl.project_dir(sb.proj) / "log.jsonl").read_text(encoding="utf-8").splitlines()
        parsed = [json.loads(line) for line in raw]          # every line is whole, valid JSON
        assert len(parsed) == workers * count, len(parsed)
        assert len({e["id"] for e in parsed}) == len(parsed)
        assert not (cl.project_dir(sb.proj) / "log.lock").exists()
    finally:
        sb.close()


def test_retention_compaction():
    sb = Sandbox()
    try:
        cfg = {"burst_seconds": 30, "retention_days": 90, "snapshot_cap_mb": 200}
        now = time.time()
        sb.write("old.py", "a\n")
        cl.ensure_snapshot(sb.proj / "old.py")
        cl.record_change(sb.proj, "old.py", b"a\nb\n", cl.EDITOR_USER, True, now=now - 100 * 86400, config=cfg)
        sb.write("new.py", "a\n")
        cl.ensure_snapshot(sb.proj / "new.py")
        cl.record_change(sb.proj, "new.py", b"a\nb\n", cl.EDITOR_USER, True, now=now - 60, config=cfg)
        cl.record_change(sb.proj, "new.py", b"a\nb\nc\n", cl.EDITOR_USER, True, now=now - 50, config=cfg)
        assert len(cl.read_entries(sb.proj)) == 3
        res = cl.compact(sb.proj, retention_days=90, now=now)
        # Old entry gone; the superseded first event of the new.py burst gone too.
        assert res == {"kept": 1, "dropped": 2}
        rows = cl.group_bursts(cl.read_entries(sb.proj))
        assert [(r["file"], cl.format_lines(r)) for r in rows] == [("new.py", "2–3")]
    finally:
        sb.close()


def test_snapshot_cap_lru():
    sb = Sandbox()
    try:
        for i in range(5):
            f = sb.write(f"f{i}.txt", "x" * 300_000)
            cl.ensure_snapshot(f)
            snap, _ = cl._snap_paths(cl.project_dir(sb.proj), f"f{i}.txt")
            os.utime(snap, (1000 + i, 1000 + i))
        freed = cl.enforce_snapshot_cap(cap_mb=1)
        left = sorted(p.name for p in (cl.project_dir(sb.proj) / "snapshots").glob("*.snap"))
        assert freed == 600_000 and len(left) == 3
        oldest, _ = cl._snap_paths(cl.project_dir(sb.proj), "f0.txt")
        assert not oldest.exists()
    finally:
        sb.close()


def test_clear():
    sb = Sandbox()
    try:
        f = sb.write("a.py", "x\n")
        cl.ensure_snapshot(f)
        cl.record_change(sb.proj, "a.py", b"y\n", cl.EDITOR_USER, True)
        cl.clear(sb.proj)
        assert cl.read_entries(sb.proj) == []
        assert not (cl.project_dir(sb.proj) / "snapshots").exists()
    finally:
        sb.close()


# --- hook install / uninstall -------------------------------------------------------------

def test_install_uninstall_hook_merge():
    d = Path(tempfile.mkdtemp())
    try:
        settings = d / "settings.json"
        original = ('{\n    "theme": "dark",\n    "hooks": {\n        "PostToolUse": [\n'
                    '            {\n                "matcher": "Bash",\n                "hooks": [\n'
                    '                    {\n                        "type": "command",\n'
                    '                        "command": "echo hi"\n                    }\n                ]\n'
                    '            }\n        ]\n    }\n}\n')
        settings.write_text(original, encoding="utf-8")
        r1 = cl.install_hook(settings, ROOT)
        r2 = cl.install_hook(settings, ROOT)
        assert r1["changed"] and not r2["changed"]
        assert r2["backup"] is None and len(list(d.glob("settings.json.optima-backup-*"))) == 1  # no-op: no backup
        assert Path(r1["backup"]).read_text(encoding="utf-8") == original
        data = json.loads(settings.read_text(encoding="utf-8"))
        post = data["hooks"]["PostToolUse"]
        assert len(post) == 2 and post[0]["matcher"] == "Bash"            # user hook kept, first
        assert sum(cl._is_optima_group(g) for g in post) == 1                # exactly one Optima entry
        assert sum(cl._is_optima_group(g) for g in data["hooks"]["PreToolUse"]) == 1
        assert data["theme"] == "dark"
        assert cl.hook_installed(settings)
        u = cl.uninstall_hook(settings)
        assert u["changed"]
        assert settings.read_text(encoding="utf-8") == original              # byte-for-byte restore
        assert not cl.hook_installed(settings)
        assert cl.uninstall_hook(settings)["changed"] is False
        # Fresh file: install creates it; uninstall leaves an empty object.
        fresh = d / "new" / "settings.local.json"
        cl.install_hook(fresh, ROOT)
        cl.uninstall_hook(fresh)
        assert json.loads(fresh.read_text(encoding="utf-8")) == {}
    finally:
        shutil.rmtree(d, ignore_errors=True)


def test_hook_refuses_malformed_settings():
    d = Path(tempfile.mkdtemp())
    try:
        settings = d / "settings.json"
        settings.write_text('{"hooks": []}', encoding="utf-8")
        try:
            cl.install_hook(settings, ROOT)
            raise AssertionError("expected ValueError")
        except ValueError:
            pass
        assert settings.read_text(encoding="utf-8") == '{"hooks": []}'
    finally:
        shutil.rmtree(d, ignore_errors=True)


# --- hook script end to end (subprocess, fake Claude Code payloads) ----------------------

def _run_hook(home: Path, mode: str, payload: dict) -> tuple[subprocess.CompletedProcess, float]:
    env = dict(os.environ, OPTIMA_HOME=str(home))
    cmd = cl.hook_command(ROOT)
    t = time.perf_counter()
    proc = subprocess.run([cmd["python"], "-I", "-S", cmd["script"], mode],
                          input=json.dumps(payload).encode(), capture_output=True, env=env, timeout=30)
    return proc, (time.perf_counter() - t) * 1000


def test_hook_script_end_to_end():
    sb = Sandbox()
    try:
        f = sb.write("app.py", lines(10))
        payload = {"session_id": "s1", "cwd": str(sb.proj), "hook_event_name": "PreToolUse",
                   "tool_name": "Edit", "tool_input": {"file_path": str(f), "old_string": "line 5", "new_string": "LINE 5"}}
        p, _ = _run_hook(sb.home, "pre", payload)
        assert p.returncode == 0 and p.stdout == b"" and p.stderr == b""
        f.write_text(lines(10).replace("line 5\n", "LINE 5\nline 5b\n"), encoding="utf-8")
        payload.update(hook_event_name="PostToolUse", tool_response={"filePath": str(f)})
        p, _ = _run_hook(sb.home, "post", payload)
        assert p.returncode == 0 and p.stdout == b"" and p.stderr == b""
        (row,) = cl.group_bursts(cl.read_entries(sb.proj))
        assert (row["editor"], row["confirmed"], cl.format_lines(row), cl.format_plus_minus(row), row["session_id"]) == \
            (cl.EDITOR_CLAUDE, True, "5–6", "+2 −1", "s1")
        # Garbage input, a failed tool and a file outside any project: still exit 0, silent.
        env = dict(os.environ, OPTIMA_HOME=str(sb.home))
        cmd = cl.hook_command(ROOT)
        g = subprocess.run([cmd["python"], "-I", "-S", cmd["script"], "post"], input=b"not json",
                           capture_output=True, env=env, timeout=30)
        assert g.returncode == 0 and g.stdout == b"" and g.stderr == b""
        p, _ = _run_hook(sb.home, "post", {**payload, "tool_response": "Error: string not found"})
        assert p.returncode == 0
        p, _ = _run_hook(sb.home, "post", {**payload, "tool_input": {"file_path": str(sb.dir / "elsewhere.py")}})
        assert p.returncode == 0
        assert len(cl.read_entries(sb.proj)) == 1
    finally:
        sb.close()


def test_hook_timing():
    sb = Sandbox()
    try:
        f = sb.write("t.py", lines(400))
        times = []
        for i in range(6):
            payload = {"session_id": "s", "cwd": str(sb.proj), "tool_name": "Edit",
                       "tool_input": {"file_path": str(f)}, "tool_response": {"filePath": str(f)}}
            _run_hook(sb.home, "pre", payload)
            f.write_text(lines(400).replace(f"line {i + 1}\n", f"edited {i}\n"), encoding="utf-8")
            _p, ms = _run_hook(sb.home, "post", payload)
            times.append(ms)
        times.sort()
        median = times[len(times) // 2]
        print(f"    hook post timing (ms): median {median:.0f}, max {times[-1]:.0f}")
        assert median < 300, times
    finally:
        sb.close()


if __name__ == "__main__":
    tests = [(n, f) for n, f in list(globals().items()) if n.startswith("test_") and callable(f)]
    passed = 0
    for name, fn in tests:
        try:
            fn()
            print(f"PASS {name}")
            passed += 1
        except Exception as e:  # noqa: BLE001
            import traceback
            print(f"FAIL {name}: {e!r}")
            traceback.print_exc()
    print(f"\n{passed}/{len(tests)} passed")
    sys.exit(0 if passed == len(tests) else 1)
