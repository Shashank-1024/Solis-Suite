import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent.parent))

import json
import logging
import os
import re
from datetime import datetime
from typing import Optional

import yaml
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from pydantic import BaseModel

import agent_generator as ag
from version import VERSION

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s — %(message)s")
log = logging.getLogger("optima.dashboard")

REGISTRY_FILE  = Path.home() / ".optima" / "registry.json"
DRIFT_LOG_FILE = Path.home() / ".optima" / "drift_log.json"
IDENTITY_FILE  = Path.home() / ".optima" / "identity.json"

# ---------------------------------------------------------------------------
# First-run migration: ~/.claude → ~/.optima
# ---------------------------------------------------------------------------

_OLD_REGISTRY  = Path.home() / ".claude" / "trackpilot_projects.json"
_OLD_DRIFT_LOG = Path.home() / ".claude" / "optima_drift_log.json"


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
        DRIFT_LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        if _OLD_DRIFT_LOG.exists() and not DRIFT_LOG_FILE.exists():
            shutil.copy2(_OLD_DRIFT_LOG, DRIFT_LOG_FILE)
            migrated.append("drift_log")
    except Exception as exc:
        log.warning("Migration: drift_log copy failed: %s", exc)
    if migrated:
        print(f"[Optima] Migrated {', '.join(migrated)} from ~/.claude to ~/.optima")


_migrate_optima_data()

app = FastAPI(title="Optima Dashboard", version=VERSION)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:7842"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------- helpers ----------

def _load_registry() -> dict:
    if REGISTRY_FILE.exists():
        try:
            data = json.loads(REGISTRY_FILE.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {"projects": {}}
        except Exception:
            pass
    return {"projects": {}}


def _load_drift_log() -> list:
    if DRIFT_LOG_FILE.exists():
        try:
            data = json.loads(DRIFT_LOG_FILE.read_text(encoding="utf-8"))
            return data if isinstance(data, list) else []
        except Exception:
            pass
    return []


def _save_drift_log(events: list) -> None:
    DRIFT_LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    DRIFT_LOG_FILE.write_text(
        json.dumps(events, indent=2, default=str), encoding="utf-8"
    )


def _load_raw_yaml(path: Path) -> dict:
    for name in ("trackpilot.yaml", "trackpilot.yml"):
        yaml_path = path / name
        if yaml_path.exists():
            try:
                data = yaml.safe_load(yaml_path.read_text(encoding="utf-8")) or {}
                return data if isinstance(data, dict) else {}
            except Exception:
                pass
    return {}


def _calc_spec_coverage(path: Path) -> int:
    raw = _load_raw_yaml(path)
    key_areas = ["goals", "tech_stack", "architecture", "features", "conventions"]
    covered = 0
    for area in key_areas:
        section = raw.get(area)
        if not section:
            continue
        if isinstance(section, dict) and any(
            (isinstance(v, list) and v) or (isinstance(v, str) and v.strip())
            for v in section.values()
        ):
            covered += 1
        elif isinstance(section, list) and section:
            covered += 1
        elif isinstance(section, str) and section.strip():
            covered += 1
    return int(covered / len(key_areas) * 100)


def _drift_summary_for(proj_name: str) -> dict:
    events = _load_drift_log()
    proj_events = [e for e in events if e.get("project") == proj_name]
    unresolved = sum(
        1 for e in proj_events
        if not e.get("resolved", False) and (e.get("severity") or "none").lower() != "none"
    )
    last_checked = None
    if proj_events:
        try:
            last_checked = sorted(proj_events, key=lambda e: e.get("timestamp", ""))[-1].get("timestamp", "")[:10]
        except Exception:
            pass
    return {"total_events": len(proj_events), "unresolved": unresolved, "last_checked": last_checked}


# ---------- models ----------

class SpecUpdateBody(BaseModel):
    section: str
    content: str
    mode: str = "append"


# ---------- endpoints ----------

@app.get("/api/projects")
async def get_projects():
    try:
        registry = _load_registry()
        projects = registry.get("projects", {})
        result = []
        for name, info in projects.items():
            try:
                p = Path(info.get("path", ""))
                raw = _load_raw_yaml(p) if p.exists() else {}
                proj_info = (raw.get("project") or {})

                agent_raw = ag.get_agent_status(str(p)) if p.exists() else {}
                agent_sync = {
                    "cursorrules": bool(agent_raw.get("cursorrules", {}).get("exists")),
                    "agents_md":   bool(agent_raw.get("agents_md",   {}).get("exists")),
                    "claude_md":   bool(agent_raw.get("claude_md",   {}).get("exists")),
                    "antigravity": bool(agent_raw.get("antigravity", {}).get("exists")),
                }
                decisions = ((raw.get("architecture") or {}).get("decisions")) or []

                result.append({
                    "name": name,
                    "path": info.get("path", ""),
                    "status": proj_info.get("status", "unknown"),
                    "description": proj_info.get("description", ""),
                    "registered_at": (info.get("registered_at") or "")[:10],
                    "last_loaded": (info.get("last_loaded") or "")[:10],
                    "spec_coverage": _calc_spec_coverage(p) if p.exists() else 0,
                    "drift_summary": _drift_summary_for(name),
                    "agent_sync": agent_sync,
                    "decisions_count": len(decisions) if isinstance(decisions, list) else 0,
                    "spec_format": info.get("spec_format", "unknown"),
                })
            except Exception as e:
                log.error("get_projects: error for '%s': %s", name, e)
                result.append({"name": name, "path": info.get("path", ""), "error": str(e)})

        return {"projects": result, "total": len(result), "generated_at": datetime.now().isoformat()}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/projects/{name}")
async def get_project_detail(name: str):
    try:
        registry = _load_registry()
        projects = registry.get("projects", {})
        if name not in projects:
            raise HTTPException(status_code=404, detail=f"Project '{name}' not found")

        info = projects[name]
        p = Path(info.get("path", ""))
        raw = _load_raw_yaml(p) if p.exists() else {}
        proj_info = (raw.get("project") or {})

        all_events = _load_drift_log()
        drift_events = sorted(
            [e for e in all_events if e.get("project") == name],
            key=lambda e: e.get("timestamp", ""), reverse=True
        )

        agent_sync = ag.get_agent_status(str(p)) if p.exists() else {}
        decisions = ((raw.get("architecture") or {}).get("decisions")) or []

        return {
            "name": name,
            "path": info.get("path", ""),
            "status": proj_info.get("status", "unknown"),
            "description": proj_info.get("description", ""),
            "registered_at": (info.get("registered_at") or "")[:10],
            "last_loaded": (info.get("last_loaded") or "")[:10],
            "spec_coverage": _calc_spec_coverage(p) if p.exists() else 0,
            "raw": raw,
            "drift_events": drift_events,
            "drift_summary": _drift_summary_for(name),
            "agent_sync": agent_sync,
            "decisions": decisions if isinstance(decisions, list) else [],
            "decisions_count": len(decisions) if isinstance(decisions, list) else 0,
            "spec_format": info.get("spec_format", "unknown"),
            "last_agent_sync": info.get("last_agent_sync"),
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/drift")
async def get_drift(
    project:  Optional[str] = Query(None),
    severity: Optional[str] = Query(None),
    resolved: Optional[str] = Query(None),
):
    try:
        events = _load_drift_log()
        if project:
            events = [e for e in events if e.get("project", "").lower() == project.lower()]
        if severity:
            events = [e for e in events if (e.get("severity") or "").lower() == severity.lower()]
        if resolved is not None:
            rb = resolved.lower() == "true"
            events = [e for e in events if bool(e.get("resolved", False)) == rb]
        events.sort(key=lambda e: e.get("timestamp", ""), reverse=True)
        return {"events": events, "total": len(events)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/decisions")
async def get_decisions(project: Optional[str] = Query(None)):
    try:
        registry = _load_registry()
        all_decisions = []
        for name, info in registry.get("projects", {}).items():
            if project and name.lower() != project.lower():
                continue
            p = Path(info.get("path", ""))
            if not p.exists():
                continue
            raw = _load_raw_yaml(p)
            decisions = ((raw.get("architecture") or {}).get("decisions")) or []
            if isinstance(decisions, list):
                for d in decisions:
                    if isinstance(d, dict):
                        all_decisions.append({**d, "project": name})
        all_decisions.sort(key=lambda d: d.get("date", ""), reverse=True)
        return {"decisions": all_decisions, "total": len(all_decisions)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/analytics")
async def get_analytics():
    try:
        registry = _load_registry()
        events = _load_drift_log()

        spec_coverage_by_project: dict = {}
        decisions_by_project: dict = {}
        total_decisions = 0
        most_violated: dict = {}

        for name, info in registry.get("projects", {}).items():
            p = Path(info.get("path", ""))
            spec_coverage_by_project[name] = _calc_spec_coverage(p) if p.exists() else 0
            if p.exists():
                raw = _load_raw_yaml(p)
                dec = ((raw.get("architecture") or {}).get("decisions")) or []
                cnt = len(dec) if isinstance(dec, list) else 0
            else:
                cnt = 0
            decisions_by_project[name] = cnt
            total_decisions += cnt

        week_counts: dict = {}
        for e in events:
            ts = e.get("timestamp", "")
            try:
                dt = datetime.fromisoformat(ts)
                wk = dt.strftime("%Y-W%W")
                week_counts[wk] = week_counts.get(wk, 0) + 1
            except Exception:
                pass
        drift_by_week = [{"week": k, "count": v} for k, v in sorted(week_counts.items())]

        for e in events:
            for v in (e.get("violations") or []):
                rule = v.get("rule", "")
                if rule:
                    most_violated[rule] = most_violated.get(rule, 0) + 1
        top_violated = sorted(
            [{"rule": k, "count": v} for k, v in most_violated.items()],
            key=lambda x: -x["count"]
        )[:5]

        return {
            "spec_coverage_by_project": spec_coverage_by_project,
            "drift_events_by_week": drift_by_week,
            "most_violated_constraints": top_violated,
            "decisions_by_project": decisions_by_project,
            "total_projects": len(registry.get("projects", {})),
            "total_drift_events": len(events),
            "total_decisions": total_decisions,
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/projects/{name}/spec")
async def update_project_spec(name: str, body: SpecUpdateBody):
    try:
        registry = _load_registry()
        projects = registry.get("projects", {})
        if name not in projects:
            raise HTTPException(status_code=404, detail=f"Project '{name}' not found")

        p = Path(projects[name].get("path", ""))
        yaml_path = p / "trackpilot.yaml"
        if not yaml_path.exists():
            raise HTTPException(status_code=400, detail="No trackpilot.yaml found for this project")

        try:
            data = yaml.safe_load(yaml_path.read_text(encoding="utf-8")) or {}
        except Exception as e:
            raise HTTPException(status_code=400, detail=f"Failed to parse YAML: {e}")

        parts = body.section.split(".")
        current = data
        for part in parts[:-1]:
            if not isinstance(current.get(part), dict):
                current[part] = {}
            current = current[part]

        key = parts[-1]
        existing = current.get(key)

        if body.mode == "replace":
            current[key] = [body.content] if isinstance(existing, list) else body.content
        else:
            if isinstance(existing, list):
                existing.append(body.content)
            elif isinstance(existing, str) and existing:
                current[key] = [existing, body.content]
            else:
                current[key] = [body.content]

        yaml_path.write_text(
            yaml.dump(data, default_flow_style=False, allow_unicode=True, sort_keys=False),
            encoding="utf-8",
        )
        return {"success": True, "message": f"Updated '{body.section}' in trackpilot.yaml"}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/projects/{name}/sync-agents")
async def sync_agents(name: str):
    try:
        registry = _load_registry()
        projects = registry.get("projects", {})
        if name not in projects:
            raise HTTPException(status_code=404, detail=f"Project '{name}' not found")

        p = Path(projects[name].get("path", ""))
        if not p.exists():
            raise HTTPException(status_code=400, detail=f"Project path does not exist: {p}")

        spec = _load_raw_yaml(p)
        path_str = str(p)
        report = {}

        for fname, gen_fn in [
            (".cursorrules", ag.generate_cursorrules),
            ("AGENTS.md",    ag.generate_agents_md),
            ("CLAUDE.md",    ag.generate_claude_md),
            (".antigravity", ag.generate_antigravity_config),
        ]:
            try:
                content = gen_fn(spec, path_str)
                (p / fname).write_text(content, encoding="utf-8")
                report[fname] = "synced"
            except Exception as e:
                report[fname] = f"error: {e}"

        return {"success": True, "report": report}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/drift/{event_id}/resolve")
async def resolve_drift_event(event_id: str):
    try:
        events = _load_drift_log()
        matched = False
        for e in events:
            eid   = e.get("id", "")
            chash = e.get("commit_hash", "")
            if event_id in (eid, chash, eid[:7] if eid else "", chash[:7] if chash else ""):
                e["resolved"] = True
                e["resolved_at"] = datetime.now().isoformat()
                matched = True
                break
        if not matched:
            raise HTTPException(status_code=404, detail=f"Drift event '{event_id}' not found")
        _save_drift_log(events)
        return {"success": True}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/projects/register")
async def register_project(body: dict):
    try:
        name = body.get("name", "").strip()
        path = body.get("path", "").strip()
        if not name or not path:
            raise HTTPException(status_code=400, detail="Name and path are required")
        if not Path(path).exists():
            raise HTTPException(status_code=400, detail=f"Path does not exist: {path}")
        registry: dict = {}
        if REGISTRY_FILE.exists():
            registry = json.loads(REGISTRY_FILE.read_text(encoding="utf-8"))
        if "projects" not in registry:
            registry["projects"] = {}
        registry["projects"][name] = {
            "path": path,
            "registered_at": datetime.now().isoformat(),
            "last_loaded": datetime.now().isoformat(),
            "spec_format": "trackpilot.yaml",
        }
        REGISTRY_FILE.parent.mkdir(parents=True, exist_ok=True)
        REGISTRY_FILE.write_text(json.dumps(registry, indent=2), encoding="utf-8")
        return {"success": True, "message": f"Project '{name}' registered at {path}"}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ---------- spec intelligence ----------

def _load_project_path(name: str) -> Path:
    if REGISTRY_FILE.exists():
        registry = json.loads(REGISTRY_FILE.read_text(encoding="utf-8"))
        projects = registry.get("projects", {})
        if name in projects:
            return Path(projects[name]["path"])
        log.warning(
            "intelligence 404 — requested=%r  available=%r  registry=%s",
            name, list(projects.keys()), REGISTRY_FILE,
        )
    else:
        log.warning("intelligence 404 — registry file not found at %s", REGISTRY_FILE)
    raise HTTPException(status_code=404, detail=f"Project '{name}' not found in registry")


def _load_spec_yaml(project_path: Path) -> dict:
    for fname in ("trackpilot.yaml", "trackpilot.yml"):
        f = project_path / fname
        if f.exists():
            try:
                return yaml.safe_load(f.read_text(encoding="utf-8", errors="replace")) or {}
            except Exception:
                return {}
    return {}


@app.get("/api/intelligence/{name}")
async def get_intelligence(name: str):
    try:
        import spec_intelligence as _si
        project_path = _load_project_path(name)
        spec = _load_spec_yaml(project_path)

        bd = _si.calculate_coverage_score(spec, project_path)
        total = bd["total"]
        grade = (
            "Excellent" if total >= 80
            else "Good" if total >= 60
            else "Needs Work" if total >= 40
            else "Poor"
        )

        conflicts = _si.detect_conflicts_data(spec)
        suggestions = _si.suggest_constraints_data(spec, project_path)

        return {
            "project": name,
            "coverage_score": total,
            "spec_health": grade,
            "coverage_breakdown": {
                "required_tech": bd["required_tech"],
                "prohibited_absent": bd["prohibited_absent"],
                "sections_complete": bd["sections_complete"],
                "features_present": bd["features_present"],
                "conventions_followed": bd["conventions_followed"],
            },
            "conflicts": conflicts,
            "suggestions_count": len(suggestions),
            "details": bd.get("details", {}),
        }
    except HTTPException:
        raise
    except Exception as e:
        log.error("get_intelligence(%s): %s", name, e)
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/intelligence/{name}/suggest")
async def get_intelligence_suggestions(name: str):
    try:
        import spec_intelligence as _si
        project_path = _load_project_path(name)
        spec = _load_spec_yaml(project_path)

        suggestions = _si.suggest_constraints_data(spec, project_path)
        patterns = _si.scan_codebase_patterns(project_path)

        return {
            "project": name,
            "suggestions": suggestions,
            "patterns": {
                "python_files": patterns["python_files"],
                "jsx_tsx_files": patterns["jsx_tsx_files"],
                "has_tests_dir": patterns["has_tests_dir"],
                "total_files": patterns["total_files"],
                "top_level_folders": patterns["top_level_folders"],
            },
        }
    except HTTPException:
        raise
    except Exception as e:
        log.error("get_intelligence_suggestions(%s): %s", name, e)
        raise HTTPException(status_code=500, detail=str(e))


# ---------- onboarding ----------

_ONBOARDING_FLAG = Path.home() / ".optima" / "onboarding_complete"
_OPTIMA_ENV_FILE = Path(__file__).parent.parent / ".env"


@app.get("/api/onboarding-status")
async def onboarding_status():
    try:
        registry = _load_registry()
        project_count = len(registry.get("projects", {}))

        has_groq_key = bool(os.environ.get("GROQ_API_KEY", "").strip())
        if not has_groq_key and _OPTIMA_ENV_FILE.exists():
            for line in _OPTIMA_ENV_FILE.read_text(encoding="utf-8").splitlines():
                stripped = line.strip()
                if stripped.startswith("GROQ_API_KEY=") and len(stripped) > len("GROQ_API_KEY="):
                    has_groq_key = True
                    break

        already_done = _ONBOARDING_FLAG.exists()
        needs_onboarding = not already_done

        identity = {"name": None, "username": None}
        if IDENTITY_FILE.exists():
            try:
                id_data = json.loads(IDENTITY_FILE.read_text(encoding="utf-8"))
                identity = {"name": id_data.get("name"), "username": id_data.get("username")}
            except Exception:
                pass

        return {
            "needs_onboarding": needs_onboarding,
            "has_groq_key": has_groq_key,
            "project_count": project_count,
            "identity": identity,
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


class GroqKeyBody(BaseModel):
    key: str


class IdentityBody(BaseModel):
    name: str
    username: str


@app.post("/api/onboarding/test-groq-key")
async def test_groq_key(body: GroqKeyBody):
    key = body.key.strip()
    if not key:
        raise HTTPException(status_code=400, detail="Key is required")
    try:
        from groq_client import GroqCallError, complete
        # Test against the configured model (GROQ_MODEL, default openai/gpt-oss-120b).
        # Reasoning tokens count toward the budget, so allow enough for a short reply.
        complete(
            [{"role": "user", "content": "Reply with the word ok."}],
            api_key=key,
            max_completion_tokens=200,
            reasoning_effort="low",
            timeout=30.0,
        )
        return {"valid": True, "error": None}
    except ImportError:
        return {"valid": False, "error": "groq package not installed — run: pip install groq"}
    except GroqCallError as e:
        return {"valid": False, "error": str(e)}
    except Exception as e:
        return {"valid": False, "error": f"Key test failed: {type(e).__name__}"}


@app.post("/api/onboarding/save-groq-key")
async def save_groq_key(body: GroqKeyBody):
    key = body.key.strip()
    if not key:
        raise HTTPException(status_code=400, detail="Key is required")
    try:
        existing_lines: list[str] = []
        if _OPTIMA_ENV_FILE.exists():
            existing_lines = _OPTIMA_ENV_FILE.read_text(encoding="utf-8").splitlines()

        new_lines: list[str] = []
        replaced = False
        for line in existing_lines:
            if line.strip().startswith("GROQ_API_KEY="):
                new_lines.append(f"GROQ_API_KEY={key}")
                replaced = True
            else:
                new_lines.append(line)
        if not replaced:
            new_lines.append(f"GROQ_API_KEY={key}")

        _OPTIMA_ENV_FILE.write_text("\n".join(new_lines) + "\n", encoding="utf-8")
        os.environ["GROQ_API_KEY"] = key
        return {"success": True}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/onboarding/complete")
async def onboarding_complete():
    try:
        _ONBOARDING_FLAG.parent.mkdir(parents=True, exist_ok=True)
        _ONBOARDING_FLAG.write_text(datetime.now().isoformat(), encoding="utf-8")
        return {"success": True}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/onboarding/save-identity")
async def save_identity(body: IdentityBody):
    try:
        identity = {
            "name": body.name.strip(),
            "username": body.username.strip(),
            "set_at": datetime.now().isoformat(),
        }
        IDENTITY_FILE.parent.mkdir(parents=True, exist_ok=True)
        IDENTITY_FILE.write_text(json.dumps(identity, indent=2), encoding="utf-8")
        return {"success": True}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/identity")
async def get_identity():
    if IDENTITY_FILE.exists():
        try:
            data = json.loads(IDENTITY_FILE.read_text(encoding="utf-8"))
            return {"name": data.get("name"), "username": data.get("username")}
        except Exception:
            pass
    return {"name": None, "username": None}


@app.get("/api/version")
async def get_version():
    return {"version": VERSION}


@app.post("/api/settings/reset-onboarding")
async def reset_setup():
    try:
        if IDENTITY_FILE.exists():
            IDENTITY_FILE.unlink()

        if _ONBOARDING_FLAG.exists():
            _ONBOARDING_FLAG.unlink()

        if _OPTIMA_ENV_FILE.exists():
            lines = _OPTIMA_ENV_FILE.read_text(encoding="utf-8").splitlines()
            kept = [l for l in lines if not l.strip().startswith("GROQ_API_KEY=")]
            _OPTIMA_ENV_FILE.write_text("\n".join(kept) + ("\n" if kept else ""), encoding="utf-8")

        os.environ.pop("GROQ_API_KEY", None)
        log.info("reset-onboarding: setup state cleared")
        return {"success": True}
    except Exception as e:
        log.error("reset-onboarding: FAILED — %s", e)
        raise HTTPException(status_code=500, detail=str(e))


# ---------- static / SPA catch-all ----------

dist_path = Path(__file__).parent / "frontend" / "dist"


@app.get("/{full_path:path}")
async def serve_react_app(full_path: str):
    # Serve actual static files (JS, CSS, images, etc.) directly
    requested_file = dist_path / full_path
    if requested_file.exists() and requested_file.is_file():
        return FileResponse(requested_file)

    # SPA fallback: serve index.html and let React Router handle the route
    index_file = dist_path / "index.html"
    if index_file.exists():
        return FileResponse(index_file)

    # Frontend not built yet
    return HTMLResponse("""<!DOCTYPE html>
<html><head><title>Optima Dashboard — Setup</title>
<style>
body{font-family:system-ui;max-width:600px;margin:80px auto;padding:20px;background:#0F1117;color:#E8E6F0}
h1{background:linear-gradient(135deg,#5B8DEF,#8B5CF6);-webkit-background-clip:text;-webkit-text-fill-color:transparent}
code,pre{background:#1E2438;padding:2px 8px;border-radius:6px;font-size:0.9em}
pre{padding:16px;overflow:auto;display:block}
</style></head>
<body>
<h1>&#x2B21; Optima Dashboard v""" + VERSION + """</h1>
<p>Backend is running. Build the frontend to see the dashboard:</p>
<pre>cd dashboard/frontend
npm install
npm run build</pre>
<p>Then refresh this page. API: <code>/api/projects</code></p>
</body></html>""")


if __name__ == "__main__":
    import uvicorn
    print(f"Optima Dashboard v{VERSION}  ->  http://localhost:7842")
    uvicorn.run(app, host="127.0.0.1", port=7842)
