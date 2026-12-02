"""
Optima CLI: run any Optima tool without an AI coding agent.

Usage:
  python cli.py "<natural language>"              routes through the `optima` dispatcher
  python cli.py --tool <name> --args '<json>'     calls a tool directly with kwargs
  python cli.py --list                            lists tools grouped by category
  python cli.py --status                          reports whether optional features are configured
  python cli.py --live-check <file> --project <dir>
                                                  checks one saved file against the spec's
                                                  tech_stack.prohibited list (VS Code Live Spec
                                                  Monitor; no AI, not an MCP tool)
  Add --json to any mode for machine-readable output (raw markdown in "output").

Human output: tool results are markdown. When stdout is a terminal they are pretty-printed
(tables box-drawn, or one "Header: value" block per row if wider than the terminal; bold
shown with ANSI unless NO_COLOR is set). --pretty forces this when piped; --raw always
prints the markdown unchanged.

stdout carries ONLY the result (plain text or one JSON document). Everything else
(logs, warnings, stray prints from tools or subprocesses) goes to the log file or stderr.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
LOG_PATH = ROOT / "trackpilot.log"
DASHBOARD_URL = "http://localhost:7842"
DASHBOARD_PORT = 7842

# 1. Environment first: .env must be loaded before importing any local module.
try:
    from dotenv import load_dotenv
    load_dotenv(ROOT / ".env")
except ImportError:
    pass

# 2. Protect stdout. Keep a private handle to the real stdout for the final result,
#    then point fd 1 (and sys.stdout) at stderr so nothing else can write to it —
#    not module-level prints, not tool prints, not child processes inheriting fd 1.
_REAL_STDOUT_FD = os.dup(1)
_STDOUT_IS_TTY = os.isatty(_REAL_STDOUT_FD)
os.dup2(2, 1)
sys.stdout = sys.stderr

import argparse
import ast
import inspect
import io
import json
import logging
import shutil
import socket
import subprocess
import time
import traceback
import typing
import warnings

logging.basicConfig(
    filename=str(LOG_PATH),
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
)
logging.captureWarnings(True)
warnings.simplefilter("default")
log = logging.getLogger("optima.cli")

if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

# ---------------------------------------------------------------------------
# Tool metadata (the only hand-maintained part; names/params come from server.py)
# ---------------------------------------------------------------------------

CATEGORY_ORDER = ["Spec", "Projects", "Session & Sync", "Drift", "Change Log", "Agents", "Intelligence", "Dashboard",
                  "Other"]

META: dict[str, dict] = {
    # Spec
    "get_spec":                  {"category": "Spec"},
    "get_section":               {"category": "Spec"},
    "validate_spec":             {"category": "Spec"},
    "find_spec_sources":         {"category": "Spec"},
    "search_spec":               {"category": "Spec"},
    "update_section":            {"category": "Spec", "writes": True},
    "add_decision":              {"category": "Spec", "writes": True},
    "update_spec_from_readme":   {"category": "Spec", "writes": True},
    "create_spec_from_template": {"category": "Spec", "writes": True},
    "export_spec":               {"category": "Spec", "writes": True},
    # Projects
    "optima":                    {"category": "Projects"},
    "health_check":              {"category": "Projects"},
    "list_projects":             {"category": "Projects", "long_running": True},
    "list_registered_projects":  {"category": "Projects"},
    "register_project":          {"category": "Projects", "writes": True},
    # Session & Sync
    "get_session_context":       {"category": "Session & Sync"},
    "get_diff_summary":          {"category": "Session & Sync"},
    "compare_spec_to_code":      {"category": "Session & Sync", "long_running": True},
    # Drift
    "detect_drift":              {"category": "Drift", "needs_groq": True, "long_running": True},
    "get_drift_history":         {"category": "Drift"},
    "mark_drift_resolved":       {"category": "Drift", "writes": True},
    "install_drift_hook":        {"category": "Drift", "writes": True},
    # Change Log
    "get_change_log":            {"category": "Change Log"},
    "set_change_tracking":       {"category": "Change Log", "writes": True},
    "clear_change_log":          {"category": "Change Log", "writes": True},
    "install_change_hook":       {"category": "Change Log", "writes": True},
    "uninstall_change_hook":     {"category": "Change Log", "writes": True},
    # Agents
    "sync_all_agents":           {"category": "Agents", "writes": True},
    "sync_agent":                {"category": "Agents", "writes": True},
    "agent_status":              {"category": "Agents"},
    "install_sync_hook":         {"category": "Agents", "writes": True},
    # Intelligence
    "suggest_constraints":       {"category": "Intelligence"},
    "detect_spec_conflicts":     {"category": "Intelligence"},
    "spec_coverage_report":      {"category": "Intelligence"},
    "spec_history":              {"category": "Intelligence"},
    # Groq is optional here: the tool degrades gracefully without a key.
    "recommend_spec_improvements": {"category": "Intelligence", "long_running": True},
    # Dashboard
    "open_dashboard":            {"category": "Dashboard"},
}

# Known enum values per (tool, param). Mirrors validation inside server.py.
ENUMS: dict[tuple[str, str], list[str]] = {
    ("create_spec_from_template", "template"): ["fastapi", "react", "fullstack", "cli", "mcp"],
    ("export_spec", "format"):                 ["markdown", "claudemd", "pdf"],
    ("sync_agent", "agent"):                   ["cursor", "codex", "claude", "antigravity"],
    ("update_section", "mode"):                ["append", "replace"],
    ("get_change_log", "editor"):              ["", "user", "ai", "confirmed", "likely", "claude", "mcp"],
    ("install_change_hook", "scope"):          ["user", "project"],
    ("uninstall_change_hook", "scope"):        ["user", "project"],
}

# ---------------------------------------------------------------------------
# Output helpers
# ---------------------------------------------------------------------------


_OUT: io.TextIOWrapper | None = None


def _real_stdout() -> io.TextIOWrapper:
    """
    Text stream on the real stdout. UTF-8 with no newline translation, so piped bytes are
    exactly what they were before. On a Windows console CPython backs this with
    _WindowsConsoleIO (WriteConsoleW), so box-drawing characters display correctly in
    PowerShell/cmd whatever the console code page is.
    """
    global _OUT
    if _OUT is None:
        _OUT = io.open(_REAL_STDOUT_FD, "w", encoding="utf-8", errors="replace", newline="", closefd=False)
    return _OUT


def _emit(text: str) -> None:
    """Write the final result to the real stdout (the only thing that ever does)."""
    data = text if text.endswith("\n") else text + "\n"
    out = _real_stdout()
    out.write(data)
    out.flush()


def _emit_json(obj) -> None:
    _emit(json.dumps(obj, ensure_ascii=False))


def _box_style() -> str:
    """'unicode' box drawing unless the terminal provably cannot show it, then '+-|' ASCII."""
    if sys.platform != "win32" or not _STDOUT_IS_TTY:
        return "unicode"
    raw = getattr(getattr(_real_stdout(), "buffer", None), "raw", None)
    if type(raw).__name__ == "_WindowsConsoleIO":
        return "unicode"
    # Legacy stdio mode (PYTHONLEGACYWINDOWSSTDIO): UTF-8 bytes only display right on code page 65001.
    try:
        import ctypes
        return "unicode" if ctypes.windll.kernel32.GetConsoleOutputCP() == 65001 else "ascii"
    except Exception:
        return "ascii"


def _enable_ansi() -> bool:
    """ANSI styling is usable on the real stdout (turns on VT processing on Windows consoles)."""
    if sys.platform != "win32":
        return True
    try:
        import ctypes
        import msvcrt
        k32 = ctypes.windll.kernel32
        handle = msvcrt.get_osfhandle(_REAL_STDOUT_FD)
        mode = ctypes.c_uint32()
        if not k32.GetConsoleMode(handle, ctypes.byref(mode)):
            return False
        enable_vt = 0x0004  # ENABLE_VIRTUAL_TERMINAL_PROCESSING
        return bool(mode.value & enable_vt) or bool(k32.SetConsoleMode(handle, mode.value | enable_vt))
    except Exception:
        return False


def _output_columns() -> int:
    """Width available for tables: COLUMNS, else the terminal size of the real stdout, else 120."""
    env = os.environ.get("COLUMNS", "").strip()
    if env.isdigit() and int(env) > 0:
        return int(env)
    if _STDOUT_IS_TTY:
        try:
            return os.get_terminal_size(_REAL_STDOUT_FD).columns
        except OSError:
            pass
    return shutil.get_terminal_size(fallback=(120, 24)).columns if _STDOUT_IS_TTY else 120


def format_human(text: str, pretty: bool) -> str:
    """Tool output for humans: markdown unchanged, or pretty plain text (see module docstring)."""
    if not pretty:
        return text
    import formatting
    bold = None
    if _STDOUT_IS_TTY and not os.environ.get("NO_COLOR") and _enable_ansi():
        bold = lambda s: f"\x1b[1m{s}\x1b[22m"  # noqa: E731
    # One column of slack: writing into the last column makes some consoles wrap early.
    width = max(20, _output_columns() - 1)
    return formatting.render_plain(text, max_width=width, style=_box_style(), bold=bold)


# ---------------------------------------------------------------------------
# Registry built by introspection
# ---------------------------------------------------------------------------

_server = None


def _load_server():
    global _server
    if _server is None:
        import server as _srv  # noqa: E402  (stdout already protected)
        _server = _srv
        # One tool call per process: health_check shows "Mode: CLI" instead of uptime.
        _srv.CLI_MODE = True
        # CLI-only override: the MCP tool sleeps and opens a browser; here we launch
        # detached and return at once. The optima() dispatcher looks the name up in
        # the server module's globals, so patching it covers "dashboard" commands too.
        _srv.open_dashboard = _open_dashboard_detached
    return _server


def _scan_tool_names() -> list[str]:
    """Names of functions decorated with @mcp.tool / @mcp.tool() in server.py, in file order."""
    src = (ROOT / "server.py").read_text(encoding="utf-8")
    names: list[str] = []
    for node in ast.parse(src).body:
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        for dec in node.decorator_list:
            target = dec.func if isinstance(dec, ast.Call) else dec
            if (isinstance(target, ast.Attribute) and target.attr == "tool"
                    and isinstance(target.value, ast.Name) and target.value.id == "mcp"):
                names.append(node.name)
                break
    return names


def _callable_for(name: str):
    srv = _load_server()
    if name == "open_dashboard":
        return _open_dashboard_detached
    obj = getattr(srv, name, None)
    if obj is None:
        return None
    fn = getattr(obj, "fn", obj)  # standalone fastmcp may wrap in a Tool object
    return fn if callable(fn) else None


def _type_name(annotation) -> str:
    if annotation is inspect.Parameter.empty:
        return "string"
    origin = typing.get_origin(annotation)
    if origin is typing.Union:
        args = [a for a in typing.get_args(annotation) if a is not type(None)]
        if len(args) == 1:
            annotation = args[0]
    return {str: "string", int: "integer", float: "number", bool: "boolean"}.get(annotation, "string")


def _parse_docstring(doc: str, param_names: list[str]) -> tuple[str, dict[str, str]]:
    """Split docstring into (description, {param: text}). Server docstrings use 'name: text' lines."""
    lines = inspect.cleandoc(doc or "").splitlines()
    desc_lines: list[str] = []
    params: dict[str, str] = {}
    current: str | None = None
    seen_param = False
    for line in lines:
        stripped = line.strip()
        head, sep, rest = stripped.partition(":")
        if sep and head in param_names and line == line.lstrip():
            current = head
            params[head] = rest.strip()
            seen_param = True
            continue
        if current and line.startswith((" ", "\t")) and stripped:
            params[current] += " " + stripped
            continue
        current = None
        if not seen_param:
            desc_lines.append(line)
    desc = "\n".join(desc_lines).strip()
    return desc, params


def build_registry() -> list[dict]:
    tools: list[dict] = []
    for name in _scan_tool_names():
        fn = _callable_for(name)
        if fn is None:
            log.warning("cli: @mcp.tool %r not found as a callable on server module; skipped", name)
            continue
        target = fn
        sig = inspect.signature(target)
        try:
            hints = typing.get_type_hints(target)
        except Exception:
            hints = {}
        pnames = list(sig.parameters)
        desc, pdocs = _parse_docstring(inspect.getdoc(target) or "", pnames)
        params = []
        for p in sig.parameters.values():
            required = p.default is inspect.Parameter.empty
            entry = {
                "name": p.name,
                "type": _type_name(hints.get(p.name, p.annotation)),
                "required": required,
                "default": None if required else p.default,
                "description": pdocs.get(p.name, ""),
            }
            enum = ENUMS.get((name, p.name))
            if enum:
                entry["enum"] = enum
            params.append(entry)
        meta = META.get(name, {})
        tools.append({
            "name": name,
            "category": meta.get("category", "Other"),
            "description": desc,
            "params": params,
            "writes": bool(meta.get("writes", False)),
            "needs_groq": bool(meta.get("needs_groq", False)),
            "long_running": bool(meta.get("long_running", False)),
        })
    return tools


# Keep the real open_dashboard reference for introspection (signature/docstring).
def _open_dashboard_detached() -> str:
    """Opens the Optima web dashboard at http://localhost:7842"""
    dashboard_path = ROOT / "dashboard" / "dashboard.py"
    if not dashboard_path.exists():
        return f"Dashboard not found at {dashboard_path}."
    if _port_open(DASHBOARD_PORT):
        return f"Optima Dashboard is already running at {DASHBOARD_URL}"
    # Dashboard stdout/stderr go to the Optima log so startup failures are diagnosable.
    log_fh = open(LOG_PATH, "ab")
    kwargs: dict = {
        "stdin": subprocess.DEVNULL,
        "stdout": log_fh,
        "stderr": log_fh,
        "cwd": str(ROOT),
        "close_fds": True,
    }
    if sys.platform == "win32":
        kwargs["creationflags"] = (
            subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW
            | getattr(subprocess, "CREATE_BREAKAWAY_FROM_JOB", 0)
        )
    else:
        kwargs["start_new_session"] = True
    try:
        try:
            proc = subprocess.Popen([sys.executable, str(dashboard_path)], **kwargs)
        except OSError:
            # Breakaway may be refused inside some job objects; retry without it.
            if sys.platform != "win32":
                raise
            kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW
            proc = subprocess.Popen([sys.executable, str(dashboard_path)], **kwargs)
    finally:
        log_fh.close()
    # Brief check (max ~2s) so an immediate crash (e.g. missing deps) is reported
    # instead of a misleading "starting" message. Never waits for the server itself.
    deadline = time.monotonic() + 2.0
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            return (
                f"Dashboard failed to start (exit code {proc.returncode}). "
                f"Its dependencies may be missing: run `venv\\Scripts\\pip install -r dashboard\\requirements.txt`. "
                f"Details are in {LOG_PATH}."
            )
        if _port_open(DASHBOARD_PORT):
            return f"Optima Dashboard running at {DASHBOARD_URL}"
        time.sleep(0.2)
    return f"Optima Dashboard starting at {DASHBOARD_URL}"


def _port_open(port: int) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.3):
            return True
    except OSError:
        return False


# ---------------------------------------------------------------------------
# Argument coercion
# ---------------------------------------------------------------------------


class CliError(Exception):
    pass


def _coerce(value, type_name: str, pname: str):
    if type_name == "integer":
        if isinstance(value, bool):
            raise CliError(f"Parameter '{pname}' must be an integer.")
        if isinstance(value, int):
            return value
        try:
            return int(str(value).strip())
        except ValueError:
            raise CliError(f"Parameter '{pname}' must be an integer, got {value!r}.")
    if type_name == "number":
        try:
            return float(value)
        except (TypeError, ValueError):
            raise CliError(f"Parameter '{pname}' must be a number, got {value!r}.")
    if type_name == "boolean":
        if isinstance(value, bool):
            return value
        s = str(value).strip().lower()
        if s in ("true", "1", "yes", "y", "on"):
            return True
        if s in ("false", "0", "no", "n", "off", ""):
            return False
        raise CliError(f"Parameter '{pname}' must be true or false, got {value!r}.")
    if value is None:
        return ""
    return value if isinstance(value, str) else str(value)


def _prepare_kwargs(tool: dict, raw: dict) -> dict:
    known = {p["name"]: p for p in tool["params"]}
    unknown = [k for k in raw if k not in known]
    if unknown:
        valid = ", ".join(known) or "(none)"
        raise CliError(f"Unknown parameter(s) for {tool['name']}: {', '.join(unknown)}. Valid: {valid}.")
    kwargs = {}
    for pname, p in known.items():
        if pname in raw:
            kwargs[pname] = _coerce(raw[pname], p["type"], pname)
        elif p["required"]:
            raise CliError(f"Missing required parameter '{pname}' for {tool['name']}.")
    return kwargs


# ---------------------------------------------------------------------------
# Modes
# ---------------------------------------------------------------------------


def run_tool(name: str, raw_args: dict) -> dict:
    start = time.perf_counter()
    result = {"ok": False, "tool": name, "output": "", "error": None, "duration_ms": 0}
    try:
        registry = {t["name"]: t for t in build_registry()}
        tool = registry.get(name)
        if tool is None:
            raise CliError(f"Unknown tool '{name}'. Run `cli.py --list` to see available tools.")
        kwargs = _prepare_kwargs(tool, raw_args)
        fn = _callable_for(name)
        log.info("cli: running %s", name)
        out = fn(**kwargs)
        result["output"] = out if isinstance(out, str) else json.dumps(out, ensure_ascii=False, default=str)
        result["ok"] = True
    except CliError as e:
        result["error"] = str(e)
    except Exception as e:
        log.error("cli: %s failed:\n%s", name, traceback.format_exc())
        result["error"] = f"{type(e).__name__}: {e}"
    result["duration_ms"] = int((time.perf_counter() - start) * 1000)
    return result


def format_list(tools: list[dict]) -> str:
    out: list[str] = [f"Optima tools ({len(tools)})", ""]
    for cat in CATEGORY_ORDER:
        group = [t for t in tools if t["category"] == cat]
        if not group:
            continue
        out.append(f"== {cat} ==")
        for t in group:
            flags = [f for f, on in (("writes", t["writes"]), ("groq", t["needs_groq"]),
                                     ("slow", t["long_running"])) if on]
            sig = ", ".join(
                p["name"] if p["required"] else f"{p['name']}={p['default']!r}" for p in t["params"]
            )
            first = " ".join(t["description"].split("\n\n")[0].split())
            if len(first) > 110:
                first = first[:107].rstrip() + "..."
            out.append(f"  {t['name']}({sig})" + (f"  [{', '.join(flags)}]" if flags else ""))
            if first:
                out.append(f"      {first}")
        out.append("")
    return "\n".join(out).rstrip()


def _live_check(file_path: str, project: str | None, as_json: bool) -> int:
    """Run spec_loader.live_spec_check (regex scan, no server import, no AI)."""
    start = time.perf_counter()
    if not project:
        doc = {"ok": False, "violations": [], "error": "--live-check needs --project <dir>."}
    else:
        try:
            import spec_loader
            res = json.loads(spec_loader.live_spec_check(file_path, project))
            doc = {"ok": res.get("error") is None, "violations": res.get("violations", []),
                   "error": res.get("error")}
        except Exception as e:
            log.error("cli --live-check failed:\n%s", traceback.format_exc())
            doc = {"ok": False, "violations": [], "error": f"{type(e).__name__}: {e}"}
    doc["duration_ms"] = int((time.perf_counter() - start) * 1000)
    if as_json:
        _emit_json(doc)
    elif doc["ok"]:
        vs = doc["violations"]
        _emit("No violations." if not vs else "\n".join(
            f"{v['file']}:{v['line']}  [{v['severity']}] {v['rule']}  {v['evidence']}" for v in vs))
    else:
        print(f"Error: {doc['error']}", file=sys.stderr)
    return 0 if doc["ok"] else 1


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="cli.py", description="Run Optima tools without an AI agent.")
    parser.add_argument("command", nargs="*", help="natural-language command (e.g. \"health\")")
    parser.add_argument("--tool", help="tool name to call directly")
    parser.add_argument("--args", default="{}", help="JSON object of tool arguments")
    parser.add_argument("--list", action="store_true", help="list available tools")
    parser.add_argument("--status", action="store_true", help="show optional feature configuration")
    parser.add_argument("--live-check", metavar="FILE",
                        help="check FILE against tech_stack.prohibited in --project's spec")
    parser.add_argument("--project", metavar="DIR", help="project folder for --live-check")
    parser.add_argument("--json", action="store_true", help="machine-readable output")
    style = parser.add_mutually_exclusive_group()
    style.add_argument("--pretty", action="store_true",
                       help="pretty-print tables and bold even when stdout is not a terminal")
    style.add_argument("--raw", action="store_true", help="print the raw markdown output unchanged")

    want_json = "--json" in argv
    try:
        ns = parser.parse_args(argv)
    except SystemExit as e:
        # argparse already wrote usage/errors to stderr (fd 1 is redirected there too).
        if want_json:
            _emit_json({"ok": False, "tool": None, "output": "", "error": "Invalid command-line arguments.",
                        "duration_ms": 0})
        return 1 if e.code else 0

    if ns.list:
        try:
            tools = build_registry()
        except Exception as e:
            log.error("cli --list failed:\n%s", traceback.format_exc())
            if ns.json:
                _emit_json({"ok": False, "tool": None, "output": "", "error": f"{type(e).__name__}: {e}",
                            "duration_ms": 0})
            else:
                print(f"Error: {e}", file=sys.stderr)
            return 1
        _emit_json(tools) if ns.json else _emit(format_list(tools))
        return 0

    if ns.status:
        # Report only booleans; never the values themselves.
        status = {"groq_configured": bool(os.environ.get("GROQ_API_KEY", "").strip()),
                  "dashboard_running": _port_open(DASHBOARD_PORT)}
        _emit_json(status) if ns.json else _emit("\n".join(f"{k}: {v}" for k, v in status.items()))
        return 0

    if ns.live_check:
        return _live_check(ns.live_check, ns.project, ns.json)

    if ns.tool:
        try:
            raw = json.loads(ns.args or "{}")
            if not isinstance(raw, dict):
                raise ValueError("must be a JSON object")
        except ValueError as e:
            result = {"ok": False, "tool": ns.tool, "output": "",
                      "error": f"--args is not a valid JSON object ({e}).", "duration_ms": 0}
        else:
            result = run_tool(ns.tool, raw)
    elif ns.command:
        result = run_tool("optima", {"command": " ".join(ns.command)})
    else:
        parser.print_usage(sys.stderr)
        result = {"ok": False, "tool": None, "output": "",
                  "error": "No command given. Use \"<command>\", --tool, or --list.", "duration_ms": 0}

    if ns.json:
        _emit_json(result)
    elif result["ok"]:
        _emit(format_human(result["output"], pretty=ns.pretty or (_STDOUT_IS_TTY and not ns.raw)))
    else:
        print(f"Error: {result['error']}", file=sys.stderr)
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    try:
        code = main(sys.argv[1:])
    except Exception as exc:  # last-resort guard: never dump a traceback to stdout
        log.error("cli fatal:\n%s", traceback.format_exc())
        if "--json" in sys.argv:
            _emit_json({"ok": False, "tool": None, "output": "", "error": f"{type(exc).__name__}: {exc}",
                        "duration_ms": 0})
        else:
            print(f"Error: {exc}", file=sys.stderr)
        code = 1
    sys.stdout.flush()
    sys.stderr.flush()
    sys.exit(code)
