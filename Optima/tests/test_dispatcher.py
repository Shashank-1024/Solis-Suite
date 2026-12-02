"""
Routing tests for the optima() natural-language dispatcher in server.py.

They call server._optima_plan(), which decides which tool a phrase runs (and with what
arguments) without running it, so no files, registry or network are touched.

Run:  python tests/test_dispatcher.py      (or: pytest tests/test_dispatcher.py)
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import server  # noqa: E402

PROJECTS = ["Optima", "Weave", "OutreachOS", "HealthApp"]

# (phrase, expected tool, expected kwargs subset or None). tool None = answered directly.
CASES: list[tuple[str, str | None, dict | None]] = [
    # --- every command listed by "optima help" (placeholders filled in) -------
    ("health", "health_check", {}),
    ("status", "health_check", {}),
    ("version", "health_check", {}),
    ("list my projects", "list_registered_projects", {}),  # "my project" wins, as before
    ("scan for projects", "list_projects", {}),
    ("registered", "list_registered_projects", {}),
    ("my projects", "list_registered_projects", {}),
    ("session context for Optima", "get_session_context", {"project": "Optima"}),
    ("spec for Optima", "get_spec", {"project_path": "Optima"}),
    ("section goals for Optima", "get_section", {"project_path": "Optima", "section": "goals"}),
    ("validate Optima", "validate_spec", {"project_path": "Optima"}),
    ("sources for Optima", "find_spec_sources", {"project_path": "Optima"}),
    ("compare code in Optima", "compare_spec_to_code", {"project": "Optima"}),
    ("last 5 commits in Optima", "get_diff_summary", {"project": "Optima", "commits": 5}),
    ("update goals in Optima", None, None),
    ("decision for Optima", None, None),
    ("generate spec for Optima", "update_spec_from_readme", {"project": "Optima"}),
    ("register MyProj C:\\code\\myproj", "register_project", {"name": "MyProj", "path": "C:\\code\\myproj"}),
    ("search for PostgreSQL", "search_spec", {"keyword": "PostgreSQL"}),
    ("which projects use React", "search_spec", {"keyword": "React"}),
    ("create spec for Optima using fastapi template", "create_spec_from_template",
     {"project": "Optima", "template": "fastapi"}),
    ("export Optima as markdown", "export_spec", {"project": "Optima", "format": "markdown"}),
    ("export Optima as pdf", "export_spec", {"project": "Optima", "format": "pdf"}),
    ("create claudemd for Optima", "export_spec", {"project": "Optima", "format": "claudemd"}),
    ("detect drift in Optima", "detect_drift", {"project": "Optima", "commits": 1}),
    ("show drift history for Optima", "get_drift_history", {"project": "Optima", "limit": 10}),
    ("resolve drift for Optima abc1234", "mark_drift_resolved", {"project": "Optima", "event_id": "abc1234"}),
    ("install drift hook for Optima", "install_drift_hook", {"project": "Optima"}),
    ("sync all agents for Optima", "sync_all_agents", {"project": "Optima"}),
    ("sync cursor for Optima", "sync_agent", {"project": "Optima", "agent": "cursor"}),
    ("sync codex for Optima", "sync_agent", {"project": "Optima", "agent": "codex"}),
    ("sync claude for Optima", "sync_agent", {"project": "Optima", "agent": "claude"}),
    ("sync antigravity for Optima", "sync_agent", {"project": "Optima", "agent": "antigravity"}),
    ("agent status for Optima", "agent_status", {"project": "Optima"}),
    ("install sync hook for Optima", "install_sync_hook", {"project": "Optima"}),
    ("open dashboard", "open_dashboard", {}),
    ("web ui", "open_dashboard", {}),
    ("browser", "open_dashboard", {}),
    ("spec coverage for Optima", "spec_coverage_report", {"project": "Optima"}),
    ("spec conflicts for Optima", "detect_spec_conflicts", {"project": "Optima"}),
    ("suggest constraints for Optima", "suggest_constraints", {"project": "Optima"}),
    ("spec history for Optima", "spec_history", {"project": "Optima"}),
    ("recommend improvements for Optima", "recommend_spec_improvements", {"project": "Optima"}),

    # --- collisions: the more specific phrase must win ------------------------
    ("spec coverage for Optima", "spec_coverage_report", {"project": "Optima"}),
    ("spec history for Optima", "spec_history", {"project": "Optima"}),
    ("spec conflicts for Optima", "detect_spec_conflicts", {"project": "Optima"}),
    ("spec for Optima", "get_spec", {"project_path": "Optima"}),
    ("show spec for Weave", "get_spec", {"project_path": "Weave"}),
    ("check spec coverage for Optima", "spec_coverage_report", {"project": "Optima"}),
    ("spec changes for Optima", "spec_history", {"project": "Optima"}),
    ("drift for Optima", "detect_drift", {"project": "Optima", "commits": 1}),
    ("drift in Optima", "detect_drift", {"project": "Optima"}),
    ("drift history for Optima", "get_drift_history", {"project": "Optima"}),
    ("drift log for Optima", "get_drift_history", {"project": "Optima"}),
    ("drift hook for Optima", "install_drift_hook", {"project": "Optima"}),
    ("sync all agents for Optima", "sync_all_agents", {"project": "Optima"}),
    ("sync claude for Optima", "sync_agent", {"project": "Optima", "agent": "claude"}),
    ("sync claude.md for Optima", "sync_agent", {"project": "Optima", "agent": "claude"}),
    ("sync hook for Optima", "install_sync_hook", {"project": "Optima"}),
    ("agent sync for Optima", "agent_status", {"project": "Optima"}),
    ("missing rules for Optima", "suggest_constraints", {"project": "Optima"}),
    ("analyze spec for Optima", "recommend_spec_improvements", {"project": "Optima"}),
    ("analyze Optima", "detect_drift", {"project": "Optima"}),

    # --- project names and arguments do not drive routing ---------------------
    ("spec for HealthApp", "get_spec", {"project_path": "HealthApp"}),
    ("search for spec coverage", "search_spec", {"keyword": "spec coverage"}),
    ("register HealthApp C:\\code\\health", "register_project", {"name": "HealthApp"}),
    ("register MacProj /home/me/macproj", "register_project", {"name": "MacProj", "path": "/home/me/macproj"}),

    # --- v0.12 Change Log -----------------------------------------------------
    ("change log for Optima", "get_change_log", {"project": "Optima"}),
    ("changelog for Weave", "get_change_log", {"project": "Weave"}),
    ("who changed Optima today", "get_change_log", {"project": "Optima", "since": "today"}),
    ("who edited files in Optima", "get_change_log", {"project": "Optima"}),
    ("ai changes in Optima", "get_change_log", {"project": "Optima", "editor": "ai"}),
    ("change log for Optima by claude", "get_change_log", {"project": "Optima", "editor": "claude"}),
    ("likely ai edits in Optima", "get_change_log", {"project": "Optima", "editor": "likely"}),
    ("user change log for Optima", "get_change_log", {"project": "Optima", "editor": "user"}),
    ("edit history for Optima", "get_change_log", {"project": "Optima"}),
    ("pause tracking for Optima", "set_change_tracking", {"project": "Optima", "enabled": False}),
    ("stop tracking Optima", "set_change_tracking", {"project": "Optima", "enabled": False}),
    ("resume tracking for Optima", "set_change_tracking", {"project": "Optima", "enabled": True}),
    ("start tracking Optima", "set_change_tracking", {"project": "Optima", "enabled": True}),
    ("clear change log for Optima", "clear_change_log", {"project": "Optima"}),
    ("clear history for Optima", "clear_change_log", {"project": "Optima"}),
    ("install change hook", "install_change_hook", {"scope": "user"}),
    ("install claude code hook", "install_change_hook", {"scope": "user"}),
    ("install change hook for project Optima", "install_change_hook", {"scope": "project", "project": "Optima"}),
    ("uninstall change hook", "uninstall_change_hook", {"scope": "user"}),
    ("remove claude hook", "uninstall_change_hook", {"scope": "user"}),
    # neighbours that must keep their old routes
    ("install drift hook for Optima", "install_drift_hook", {"project": "Optima"}),
    ("recent changes in Optima", "get_diff_summary", {"project": "Optima"}),
    ("history for Optima", "get_diff_summary", {"project": "Optima"}),
    ("session start for Optima", "get_session_context", {"project": "Optima"}),

    # --- "optima:" prefix, as written in the docs -----------------------------
    ("optima: health", "health_check", {}),
    ("optima: spec coverage for Optima", "spec_coverage_report", {"project": "Optima"}),
    ("optima: register MyProject /path/to/myproject", "register_project",
     {"name": "MyProject", "path": "/path/to/myproject"}),
    ("optima: last 5 commits in OutreachOS", "get_diff_summary", {"project": "OutreachOS", "commits": 5}),
]


def _plan(phrase: str):
    return server._optima_plan(phrase, PROJECTS)


def test_routing_table() -> None:
    failures = []
    for phrase, tool, kwargs in CASES:
        got_tool, payload = _plan(phrase)
        if got_tool != tool:
            failures.append(f"{phrase!r}: expected {tool}, got {got_tool} ({str(payload)[:60]!r})")
            continue
        if tool and kwargs:
            for k, v in kwargs.items():
                if payload.get(k) != v:
                    failures.append(f"{phrase!r}: {k}={payload.get(k)!r}, expected {v!r}")
    assert not failures, "\n".join(failures)


def test_every_help_command_is_covered() -> None:
    """Each command in the help text appears (placeholders filled) in CASES."""
    _, help_text = _plan("this matches nothing at all")
    assert "available commands" in help_text
    phrases = {p.lower() for p, _, _ in CASES}
    missing = []
    for line in help_text.splitlines():
        m = re.match(r"^\| (.+?) \| .+ \|$", line)
        if not m or m.group(1) in ("Command", "---"):
            continue
        for variant in m.group(1).split(" / "):
            filled = (variant.replace("<project>", "optima").replace("<proj>", "optima")
                      .replace("<name>", "").replace("<path>", "").replace("<keyword>", "")
                      .replace("<event_id>", "").replace("<section>", "goals").replace("<tpl>", "fastapi"))
            stem = filled.split("<")[0].strip().lower()
            if not any(stem.split(" ")[0] in p and all(w in p for w in stem.split() if w) for p in phrases):
                missing.append(variant)
    assert not missing, f"help commands without a routing case: {missing}"


def test_help_commands_route_to_their_tool() -> None:
    """Help-listed phrases that name a tool must not fall through to help."""
    for phrase, tool, _ in CASES:
        if tool is None:
            continue
        got, payload = _plan(phrase)
        assert got is not None, f"{phrase!r} fell through to: {str(payload)[:80]}"


def test_need_project_message() -> None:
    got, text = _plan("spec coverage")
    assert got is None and text.startswith("Which project?")


def test_unknown_returns_help() -> None:
    got, text = _plan("hello there")
    assert got is None and "Optima — available commands:" in text


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    failed = 0
    for t in tests:
        try:
            t()
            print(f"PASS {t.__name__}")
        except AssertionError as e:
            failed += 1
            print(f"FAIL {t.__name__}\n{e}")
    print(f"\n{len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
