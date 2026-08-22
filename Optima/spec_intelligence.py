"""
Optima v0.9 — Spec Intelligence
Standalone analysis module. Called by server.py MCP tools and dashboard.py endpoints.
No new dependencies — stdlib + yaml (already required).
"""
import re
from pathlib import Path

_SKIP_DIRS = frozenset({
    "node_modules", "venv", ".venv", "__pycache__", ".git",
    "dist", "build", "migrations", ".next", ".mypy_cache", ".pytest_cache",
})
_SCAN_EXTS = frozenset({".py", ".js", ".ts", ".jsx", ".tsx"})
_MAX_BYTES  = 200 * 1024  # 200 KB

_SNAKE_RE  = re.compile(r'^[a-z][a-z0-9_]*$')
_PASCAL_RE = re.compile(r'^[A-Z][a-zA-Z0-9]+$')   # at least 2 chars to avoid single-cap files
_CAMEL_RE  = re.compile(r'^[a-z][a-zA-Z0-9]+$')

_ROUTE_DECORATORS = re.compile(
    r'@(app|router|bp)\.(get|post|put|patch|delete|route)\s*\(', re.I
)


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------

def _collect_files(directory: Path, result: list) -> None:
    try:
        for item in sorted(directory.iterdir()):
            if item.is_dir():
                if item.name in _SKIP_DIRS or item.name.startswith("."):
                    continue
                _collect_files(item, result)
            elif item.is_file() and item.suffix.lower() in _SCAN_EXTS:
                try:
                    if item.stat().st_size <= _MAX_BYTES:
                        result.append(item)
                except OSError:
                    pass
    except (PermissionError, OSError):
        pass


def _read_safe(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def _word_overlap(a: str, b: str) -> float:
    """Return fraction of words in `a` that appear in `b` (case-insensitive)."""
    wa = set(re.split(r'\W+', a.lower())) - {""}
    wb = set(re.split(r'\W+', b.lower())) - {""}
    if not wa:
        return 0.0
    return len(wa & wb) / len(wa)


# ---------------------------------------------------------------------------
# scan_codebase_patterns
# ---------------------------------------------------------------------------

def scan_codebase_patterns(project_path: Path) -> dict:
    """
    Scan source files and return a dict of detected patterns.
    Safe defaults on any error.
    """
    result: dict = {
        "python_files": 0,
        "snake_case_py": 0,
        "jsx_tsx_files": 0,
        "pascal_case_jsx": 0,
        "js_files": 0,
        "camel_case_js": 0,
        "has_try_except_routes": 0,
        "total_route_files": 0,
        "has_tests_dir": False,
        "datetime_now_naive": 0,
        "sqlalchemy_models": 0,
        "sqlalchemy_bases": [],
        "consistent_base": False,
        "imports_found": [],
        "top_level_folders": [],
        "file_count_by_type": {},
        "total_files": 0,
        "total_dirs": 0,
    }

    try:
        # Top-level folders
        try:
            tl_folders = [
                item.name for item in project_path.iterdir()
                if item.is_dir()
                and not item.name.startswith(".")
                and item.name not in _SKIP_DIRS
            ]
            result["top_level_folders"] = sorted(tl_folders)
        except (PermissionError, OSError):
            pass

        result["has_tests_dir"] = any(
            f in result["top_level_folders"] for f in ("tests", "test", "spec", "__tests__")
        )

        source_files: list[Path] = []
        _collect_files(project_path, source_files)
        result["total_files"] = len(source_files)

        internal_prefixes: list[str] = []
        base_classes: set[str] = set()

        for fpath in source_files:
            suffix = fpath.suffix.lower()
            stem   = fpath.stem

            result["file_count_by_type"][suffix] = result["file_count_by_type"].get(suffix, 0) + 1

            # --- naming conventions ---
            if suffix == ".py":
                result["python_files"] += 1
                if _SNAKE_RE.match(stem):
                    result["snake_case_py"] += 1
            elif suffix in (".jsx", ".tsx"):
                result["jsx_tsx_files"] += 1
                if _PASCAL_RE.match(stem):
                    result["pascal_case_jsx"] += 1
            elif suffix == ".js":
                result["js_files"] += 1
                if _CAMEL_RE.match(stem):
                    result["camel_case_js"] += 1

            content = _read_safe(fpath)
            if not content:
                continue

            # --- route files + try/except ---
            if suffix == ".py" and _ROUTE_DECORATORS.search(content):
                result["total_route_files"] += 1
                # Count route handlers that have try/except
                route_bodies = _ROUTE_DECORATORS.split(content)
                has_try = any("try:" in chunk and "except" in chunk for chunk in route_bodies[1:])
                if has_try or ("try:" in content and "except" in content):
                    result["has_try_except_routes"] += 1

            # --- timezone-naive datetime ---
            if suffix == ".py":
                if re.search(r'datetime\.now\s*\(\s*\)', content) and "timezone" not in content and "tzinfo" not in content:
                    result["datetime_now_naive"] += 1

            # --- SQLAlchemy ---
            if suffix == ".py" and "sqlalchemy" in content.lower():
                model_matches = re.findall(r'class\s+\w+\(([^)]+)\)', content)
                for m in model_matches:
                    m = m.strip()
                    if "Base" in m or "Model" in m:
                        result["sqlalchemy_models"] += 1
                        base_classes.add(m.split(",")[0].strip())

            # --- internal imports ---
            if suffix == ".py":
                for m in re.finditer(r'^from\s+([\w]+)[\w.]*\s+import', content, re.MULTILINE):
                    top = m.group(1)
                    skip = {
                        "fastapi", "django", "flask", "typing", "os", "sys", "pathlib",
                        "json", "datetime", "sqlalchemy", "pydantic", "abc", "re",
                        "collections", "functools", "itertools", "logging", "math",
                        "time", "uuid", "enum", "io", "copy", "inspect", "dataclasses",
                        "contextlib", "threading", "asyncio", "traceback", "hashlib",
                        "http", "urllib", "email", "base64", "binascii", "struct",
                        "yaml", "mcp", "groq", "stripe", "boto3", "requests", "httpx",
                        "watchdog", "dotenv",
                    }
                    if top not in skip and top not in internal_prefixes:
                        internal_prefixes.append(top)

        result["imports_found"] = internal_prefixes[:10]

        if len(base_classes) == 1:
            result["consistent_base"] = True
            result["sqlalchemy_bases"] = list(base_classes)
        elif base_classes:
            result["sqlalchemy_bases"] = sorted(base_classes)

    except Exception:
        pass

    return result


# ---------------------------------------------------------------------------
# check_tech_present / check_tech_absent
# ---------------------------------------------------------------------------

def check_tech_present(tech_name: str, project_path: Path) -> bool:
    """Return True if the technology name is found in requirements.txt, package.json, or imports."""
    name_lower = tech_name.lower()

    # requirements.txt
    for req_file in ("requirements.txt", "requirements-dev.txt", "requirements_dev.txt", "pyproject.toml"):
        f = project_path / req_file
        if f.exists():
            if name_lower in _read_safe(f).lower():
                return True

    # package.json
    pkg = project_path / "package.json"
    if pkg.exists() and name_lower in _read_safe(pkg).lower():
        return True

    # Source imports
    source_files: list[Path] = []
    _collect_files(project_path, source_files)
    for fpath in source_files[:200]:  # cap for speed
        content = _read_safe(fpath)
        if name_lower in content.lower():
            return True

    return False


def check_tech_absent(tech_name: str, project_path: Path) -> bool:
    """Return True if the technology is NOT found anywhere in the codebase."""
    return not check_tech_present(tech_name, project_path)


# ---------------------------------------------------------------------------
# check_feature_present
# ---------------------------------------------------------------------------

def check_feature_present(feature_name: str, project_path: Path) -> bool:
    """Return True if a folder, file, or function matching the feature keyword exists."""
    keyword = re.split(r'\W+', feature_name.lower())[0]  # first significant word
    if not keyword or len(keyword) < 3:
        return False

    # Check folder/file names
    source_files: list[Path] = []
    _collect_files(project_path, source_files)
    for fpath in source_files:
        if keyword in fpath.stem.lower():
            return True
        # Check top-level dir names too
        try:
            parts = fpath.relative_to(project_path).parts
            if any(keyword in p.lower() for p in parts):
                return True
        except ValueError:
            pass

    # Check function/class definitions
    for fpath in source_files[:150]:
        content = _read_safe(fpath)
        if re.search(r'\b' + re.escape(keyword) + r'\b', content, re.I):
            return True

    return False


# ---------------------------------------------------------------------------
# calculate_coverage_score
# ---------------------------------------------------------------------------

def calculate_coverage_score(spec: dict, project_path: Path) -> dict:
    """
    Returns a dict with scores for 5 categories (20 pts each, 100 total).
    Safe defaults on any error.
    """
    breakdown = {
        "required_tech": 0,
        "prohibited_absent": 0,
        "sections_complete": 0,
        "features_present": 0,
        "conventions_followed": 0,
        "total": 0,
        "details": {},
    }

    try:
        tech   = spec.get("tech_stack", {}) or {}
        arch   = spec.get("architecture", {}) or {}
        feats  = spec.get("features", {}) or {}
        conv   = spec.get("conventions", {}) or {}

        required    = [str(t) for t in (tech.get("required") or [])]
        prohibited  = [str(t) for t in (tech.get("prohibited") or [])]
        in_scope    = [str(f) for f in (feats.get("in_scope") or [])]
        conventions = (
            [str(c) for c in (conv.get("naming") or [])]
            + [str(c) for c in (conv.get("other") or [])]
        )

        # 1. Required tech present (20 pts)
        req_found = []
        req_missing = []
        if required:
            for t in required:
                if check_tech_present(t, project_path):
                    req_found.append(t)
                else:
                    req_missing.append(t)
            breakdown["required_tech"] = round((len(req_found) / len(required)) * 20)
        else:
            breakdown["required_tech"] = 10  # partial credit if not defined
        breakdown["details"]["required_found"] = req_found
        breakdown["details"]["required_missing"] = req_missing

        # 2. Prohibited tech absent (20 pts)
        proh_absent = []
        proh_present = []
        if prohibited:
            for t in prohibited:
                if check_tech_absent(t, project_path):
                    proh_absent.append(t)
                else:
                    proh_present.append(t)
            breakdown["prohibited_absent"] = round((len(proh_absent) / len(prohibited)) * 20)
        else:
            breakdown["prohibited_absent"] = 20  # nothing prohibited, full score
        breakdown["details"]["prohibited_absent"] = proh_absent
        breakdown["details"]["prohibited_present"] = proh_present

        # 3. Spec sections completeness (20 pts)
        key_sections = ["goals", "tech_stack", "architecture", "features", "api_contracts", "conventions", "notes", "decisions"]
        # Check architecture.decisions for "decisions"
        filled = 0
        for s in key_sections:
            if s == "decisions":
                val = (spec.get("architecture", {}) or {}).get("decisions")
            else:
                val = spec.get(s)
            if val:
                if isinstance(val, dict) and any(v for v in val.values() if v):
                    filled += 1
                elif isinstance(val, list) and val:
                    filled += 1
                elif isinstance(val, str) and val.strip():
                    filled += 1
        breakdown["sections_complete"] = round((filled / len(key_sections)) * 20)
        breakdown["details"]["sections_filled"] = filled
        breakdown["details"]["sections_total"] = len(key_sections)

        # 4. In-scope features present (20 pts)
        feat_found = []
        feat_missing = []
        if in_scope:
            for f in in_scope:
                if check_feature_present(f, project_path):
                    feat_found.append(f)
                else:
                    feat_missing.append(f)
            breakdown["features_present"] = round((len(feat_found) / len(in_scope)) * 20)
        else:
            breakdown["features_present"] = 10
        breakdown["details"]["features_found"] = feat_found
        breakdown["details"]["features_missing"] = feat_missing

        # 5. Conventions followed (20 pts)
        patterns = scan_codebase_patterns(project_path)
        conv_followed = 0
        conv_total = max(1, len(conventions))
        for c in conventions:
            c_lower = c.lower()
            matched = False
            if "snake" in c_lower and "python" in c_lower:
                if patterns["python_files"] and (patterns["snake_case_py"] / patterns["python_files"]) > 0.7:
                    matched = True
            elif "pascal" in c_lower and ("react" in c_lower or "component" in c_lower or "jsx" in c_lower):
                if patterns["jsx_tsx_files"] and (patterns["pascal_case_jsx"] / patterns["jsx_tsx_files"]) > 0.7:
                    matched = True
            elif "try" in c_lower and "except" in c_lower:
                if patterns["total_route_files"] and (patterns["has_try_except_routes"] / patterns["total_route_files"]) > 0.5:
                    matched = True
            elif "timezone" in c_lower or "utc" in c_lower or "ist" in c_lower:
                if patterns["datetime_now_naive"] == 0:
                    matched = True
            else:
                # For other conventions, partial credit — can't verify automatically
                matched = True
            if matched:
                conv_followed += 1
        if conventions:
            breakdown["conventions_followed"] = round((conv_followed / conv_total) * 20)
        else:
            breakdown["conventions_followed"] = 10
        breakdown["details"]["conventions_followed"] = conv_followed
        breakdown["details"]["conventions_total"] = len(conventions)

        breakdown["total"] = (
            breakdown["required_tech"]
            + breakdown["prohibited_absent"]
            + breakdown["sections_complete"]
            + breakdown["features_present"]
            + breakdown["conventions_followed"]
        )

    except Exception:
        breakdown["total"] = 0

    return breakdown


# ---------------------------------------------------------------------------
# suggest_constraints_data  (structured, for dashboard use)
# ---------------------------------------------------------------------------

def suggest_constraints_data(spec: dict, project_path: Path) -> list[dict]:
    """
    Returns a list of suggestion dicts:
    {rule, context, pct, add_section}
    """
    suggestions: list[dict] = []

    try:
        patterns = scan_codebase_patterns(project_path)
        conv = spec.get("conventions", {}) or {}
        existing_conv = " ".join(
            str(c) for c in (conv.get("naming", []) or []) + (conv.get("other", []) or [])
        ).lower()
        tech = spec.get("tech_stack", {}) or {}
        prohibited = " ".join(str(t) for t in (tech.get("prohibited") or [])).lower()

        # 1. snake_case Python filenames
        if patterns["python_files"] >= 3:
            ratio = patterns["snake_case_py"] / patterns["python_files"]
            if ratio >= 0.8 and "snake" not in existing_conv:
                suggestions.append({
                    "rule": "snake_case for all Python filenames",
                    "context": f"{patterns['snake_case_py']}/{patterns['python_files']} Python files ({int(ratio*100)}%)",
                    "pct": int(ratio * 100),
                    "add_section": "conventions.naming",
                })

        # 2. PascalCase React component files
        if patterns["jsx_tsx_files"] >= 3:
            ratio = patterns["pascal_case_jsx"] / patterns["jsx_tsx_files"]
            if ratio >= 0.8 and "pascal" not in existing_conv:
                suggestions.append({
                    "rule": "PascalCase for React component filenames",
                    "context": f"{patterns['pascal_case_jsx']}/{patterns['jsx_tsx_files']} JSX/TSX files ({int(ratio*100)}%)",
                    "pct": int(ratio * 100),
                    "add_section": "conventions.naming",
                })

        # 3. try/except in route handlers
        if patterns["total_route_files"] >= 2:
            ratio = patterns["has_try_except_routes"] / patterns["total_route_files"]
            if ratio >= 0.5 and "try" not in existing_conv:
                suggestions.append({
                    "rule": "All route handlers must have try/except error handling",
                    "context": f"{patterns['has_try_except_routes']}/{patterns['total_route_files']} route files ({int(ratio*100)}%)",
                    "pct": int(ratio * 100),
                    "add_section": "conventions.other",
                })

        # 4. Timezone-naive datetimes
        spec_text = str(spec).lower()
        if patterns["datetime_now_naive"] > 0 and any(kw in spec_text for kw in ("ist", "utc", "timezone")):
            suggestions.append({
                "rule": "Always use timezone-aware datetimes (datetime.now(timezone.utc))",
                "context": f"datetime.now() without timezone found in {patterns['datetime_now_naive']} file(s); spec mentions timezone",
                "pct": 0,
                "add_section": "conventions.other",
            })

        # 5. SQLAlchemy consistent base
        if patterns["sqlalchemy_models"] >= 3 and patterns["consistent_base"] and patterns["sqlalchemy_bases"]:
            base = patterns["sqlalchemy_bases"][0]
            rule = f"All SQLAlchemy models must inherit from {base}"
            if base.lower() not in existing_conv:
                suggestions.append({
                    "rule": rule,
                    "context": f"{patterns['sqlalchemy_models']} model classes all use {base}",
                    "pct": 100,
                    "add_section": "architecture.constraints",
                })

        # 6. tests/ dir exists but no testing convention
        if patterns["has_tests_dir"] and "test" not in existing_conv and "pytest" not in existing_conv:
            suggestions.append({
                "rule": "pytest for all unit and integration tests",
                "context": "tests/ directory found in project but no testing convention in spec",
                "pct": 0,
                "add_section": "conventions.other",
            })

        # 7. Out-of-scope folder check
        out_of_scope = (spec.get("features", {}) or {}).get("out_of_scope") or []
        for item in out_of_scope:
            keyword = re.split(r'\W+', str(item).lower())[0]
            if keyword and len(keyword) > 3:
                for folder in patterns["top_level_folders"]:
                    if keyword in folder.lower():
                        suggestions.append({
                            "rule": f'Folder "{folder}" matches out-of-scope item: "{item}"',
                            "context": f"Top-level folder exists that matches a feature listed as out of scope",
                            "pct": 0,
                            "add_section": "features.in_scope",
                        })

    except Exception:
        pass

    return suggestions


# ---------------------------------------------------------------------------
# detect_conflicts_data  (structured, for dashboard use)
# ---------------------------------------------------------------------------

def detect_conflicts_data(spec: dict) -> list[dict]:
    """
    Return a list of conflict dicts: {type, message}
    type: 'conflict' | 'warning' | 'info'
    """
    conflicts: list[dict] = []

    try:
        tech       = spec.get("tech_stack", {}) or {}
        required   = [str(t).lower() for t in (tech.get("required")   or [])]
        prohibited = [str(t).lower() for t in (tech.get("prohibited") or [])]

        for t in required:
            for p in prohibited:
                if t == p or t in p or p in t:
                    conflicts.append({
                        "type": "conflict",
                        "message": f"'{t}' appears in both tech_stack.required and tech_stack.prohibited",
                    })

        features  = spec.get("features", {}) or {}
        in_scope  = [str(f).lower() for f in (features.get("in_scope")    or [])]
        out_scope = [str(f).lower() for f in (features.get("out_of_scope") or [])]
        for fi in in_scope:
            for fo in out_scope:
                if _word_overlap(fi, fo) >= 0.6:
                    conflicts.append({
                        "type": "conflict",
                        "message": f"Feature '{fi}' (in_scope) strongly overlaps with out-of-scope '{fo}'",
                    })

        arch        = spec.get("architecture", {}) or {}
        constraints = [str(c).lower() for c in (arch.get("constraints") or [])]
        for c in constraints:
            for p in prohibited:
                kw = p.split()[0]
                if len(kw) > 3 and kw in c:
                    conflicts.append({
                        "type": "warning",
                        "message": f"Architecture constraint mentions '{kw}' which is in tech_stack.prohibited",
                    })

        if not required and prohibited:
            conflicts.append({
                "type": "info",
                "message": "tech_stack.required is empty but tech_stack.prohibited has entries",
            })

        for section_name, val in [
            ("goals", spec.get("goals")),
            ("tech_stack.required", required),
            ("features.in_scope", in_scope),
        ]:
            if not val:
                conflicts.append({
                    "type": "info",
                    "message": f"Section '{section_name}' is empty or missing",
                })

    except Exception:
        pass

    return conflicts
