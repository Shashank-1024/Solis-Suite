#!/usr/bin/env python3
"""
Standalone script invoked by the git post-commit hook to run automatic drift detection.
Usage: python run_drift_check.py <project_path>
"""
import logging
import os
import sys
from pathlib import Path

_OPTIMA_DIR = Path(__file__).parent
sys.path.insert(0, str(_OPTIMA_DIR))

try:
    from dotenv import load_dotenv
    load_dotenv(_OPTIMA_DIR / ".env")
except ImportError:
    pass

logging.basicConfig(
    filename=str(_OPTIMA_DIR / "trackpilot.log"),
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
)
log = logging.getLogger("optima.post_commit")


def main() -> None:
    if len(sys.argv) < 2:
        print("[Optima] Usage: run_drift_check.py <project_path>")
        sys.exit(1)

    project_path = Path(sys.argv[1]).resolve()

    api_key = os.environ.get("GROQ_API_KEY")
    if not api_key:
        print("[Optima] GROQ_API_KEY not set — skipping drift check.")
        print("[Optima] Add GROQ_API_KEY=<your-key> to the .env file in your Optima installation to enable AI drift detection.")
        sys.exit(0)

    try:
        import drift_engine
        from spec_loader import load_spec, format_spec_as_text
    except ImportError as e:
        print(f"[Optima] Import error: {e}")
        log.error("post-commit hook import error: %s", e)
        sys.exit(0)

    try:
        spec = load_spec(project_path)
        spec_text = format_spec_as_text(spec, project_path)
    except Exception as e:
        print(f"[Optima] Could not load spec: {e}")
        log.error("post-commit hook: spec load failed for %s: %s", project_path, e)
        sys.exit(0)

    try:
        commit_list, diff_text = drift_engine.get_diff_text(project_path, 1)
    except Exception as e:
        print(f"[Optima] Could not read git state: {e}")
        log.error("post-commit hook: get_diff_text failed for %s: %s", project_path, e)
        sys.exit(0)

    commit_info = commit_list[0] if commit_list else {
        "hash": "unknown", "short_hash": "unknown", "message": "unknown"
    }
    project_name = project_path.name

    try:
        analysis = drift_engine.analyze_drift(diff_text, spec_text, project_name)
    except Exception as e:
        print(f"[Optima] Drift analysis failed: {e}")
        log.error("post-commit hook: analyze_drift failed for %s: %s", project_path, e)
        sys.exit(0)

    try:
        drift_engine.save_drift_event(project_name, commit_info, analysis)
    except Exception as e:
        log.error("post-commit hook: save_drift_event failed: %s", e)

    short_hash = commit_info.get("short_hash", "?")
    if analysis.get("has_drift") and analysis.get("violations"):
        severity = analysis.get("severity", "unknown").upper()
        count = len(analysis.get("violations", []))
        print(f"\n[Optima Drift] {severity} — {count} violation(s) detected in commit {short_hash}")
        print(f"[Optima Drift] {analysis.get('summary', '')}")
        for i, v in enumerate(analysis.get("violations", []), 1):
            sev = v.get("severity", "?").upper()
            rule = v.get("rule", "?")
            print(f"  {i}. [{sev}] {rule}")
        print(f"[Optima Drift] Run: optima: show drift history for {project_name}")
    else:
        print(f"[Optima Drift] ✓ CLEAN — No spec violations detected in commit {short_hash}")


if __name__ == "__main__":
    main()
