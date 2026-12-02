"""
Claude Code hook for the Optima Change Log.

Installed by the install_change_hook tool as two exec-form hooks on
Edit|Write|MultiEdit|NotebookEdit:
  PreToolUse  -> `claude_change_hook.py pre`   snapshot the file if Optima has no snapshot yet,
                                                so the first edit of a file gets exact line numbers
  PostToolUse -> `claude_change_hook.py post`  record a confirmed "AI Agent (Claude Code)" change

Contract: fast, never blocks or fails Claude Code. Always exits 0, never writes to
stdout or stderr; its own errors go to Optima's log file (trackpilot.log).
Only files inside registered projects with change tracking on are recorded
(the filtering happens in changelog.py).
"""
import json
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOG_FILE = os.path.join(ROOT, "trackpilot.log")


def _log(message: str) -> None:
    try:
        stamp = time.strftime("%Y-%m-%d %H:%M:%S")
        with open(LOG_FILE, "a", encoding="utf-8") as fh:
            fh.write(f"{stamp} ERROR [change-hook] {message}\n")
    except Exception:
        pass


def main() -> None:
    mode = sys.argv[1] if len(sys.argv) > 1 else "post"
    raw = sys.stdin.buffer.read()
    data = json.loads(raw.decode("utf-8") or "{}")
    tool_input = data.get("tool_input") or {}
    file_path = tool_input.get("file_path") or tool_input.get("notebook_path")
    if not isinstance(file_path, str) or not file_path:
        return
    if not os.path.isabs(file_path):
        file_path = os.path.join(data.get("cwd") or os.getcwd(), file_path)

    sys.path.insert(0, ROOT)
    import changelog

    if mode == "pre":
        changelog.ensure_snapshot(file_path)
        return
    response = data.get("tool_response")
    if isinstance(response, str):  # the tool failed; nothing changed
        return
    is_new = isinstance(response, dict) and response.get("type") == "create"
    changelog.record_path(
        file_path,
        editor=changelog.EDITOR_CLAUDE,
        confirmed=True,
        detail=str(data.get("tool_name") or ""),
        session_id=data.get("session_id"),
        is_new=is_new,
    )


if __name__ == "__main__":
    # Nothing may reach Claude Code's stdout/stderr, whatever happens below.
    _devnull = open(os.devnull, "w")
    sys.stdout = sys.stderr = _devnull
    try:
        main()
    except BaseException as exc:  # noqa: BLE001 - the hook must never fail the tool call
        if not isinstance(exc, SystemExit):
            import traceback
            _log(f"{type(exc).__name__}: {exc} | {traceback.format_exc(limit=3)!r}")
    os._exit(0)
