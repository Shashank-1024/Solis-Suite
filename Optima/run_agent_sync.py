#!/usr/bin/env python3
"""
Standalone script invoked by git post-commit hook to auto-sync agent configs.
Usage: python run_agent_sync.py <project_path>
"""
import logging
import sys
import yaml
from pathlib import Path

_OPTIMA_DIR = Path(__file__).parent
sys.path.insert(0, str(_OPTIMA_DIR))

logging.basicConfig(
    filename=str(_OPTIMA_DIR / "trackpilot.log"),
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
)
log = logging.getLogger("optima.post_commit_sync")

try:
    import agent_generator as ag
except ImportError as e:
    print(f"[Optima] Import error: {e}")
    log.error("run_agent_sync: import error: %s", e)
    sys.exit(0)


def _load_spec(project_path: Path) -> dict:
    for fname in ("trackpilot.yaml", "trackpilot.yml"):
        yaml_path = project_path / fname
        if yaml_path.exists():
            try:
                data = yaml.safe_load(yaml_path.read_text(encoding="utf-8")) or {}
                return data if isinstance(data, dict) else {}
            except Exception:
                pass
    return {}


def main() -> None:
    if len(sys.argv) < 2:
        print("[Optima] Usage: run_agent_sync.py <project_path>")
        sys.exit(1)

    project_path = Path(sys.argv[1]).resolve()
    path_str = str(project_path)

    # Only sync if at least one agent config already exists
    agent_files = [
        project_path / ".cursorrules",
        project_path / "AGENTS.md",
        project_path / "CLAUDE.md",
        project_path / ".antigravity",
    ]
    if not any(f.exists() for f in agent_files):
        sys.exit(0)

    spec = _load_spec(project_path)
    if not spec:
        sys.exit(0)

    errors: list[str] = []
    for fname, gen_fn in [
        (".cursorrules", ag.generate_cursorrules),
        ("AGENTS.md", ag.generate_agents_md),
        ("CLAUDE.md", ag.generate_claude_md),
        (".antigravity", ag.generate_antigravity_config),
    ]:
        try:
            content = gen_fn(spec, path_str)
            (project_path / fname).write_text(content, encoding="utf-8")
        except Exception as e:
            errors.append(f"{fname}: {e}")

    if errors:
        print(f"[Optima Agent Sync] Completed with errors: {'; '.join(errors)}")
        log.error("run_agent_sync: errors for %s: %s", project_path, "; ".join(errors))
    else:
        print(f"[Optima Agent Sync] Agent configs updated for {project_path.name}")
        log.info("run_agent_sync: synced configs for %s", project_path)


if __name__ == "__main__":
    main()
