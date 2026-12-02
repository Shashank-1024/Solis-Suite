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
# check_tech — evidence-based technology detection (alias table in tech_aliases.py)
# ---------------------------------------------------------------------------

# Technologies in tech_aliases.TECH_ALIASES are decided from evidence: dependency manifests,
# config file names, source extensions, import statements, and (only where listed) URL / text
# patterns. Anything else falls back to a word-boundary text search and is "unverified": the
# coverage score neither credits nor penalises it, because a phrase in a comment, a template
# string or a docstring proves nothing about what the code uses.

FOUND, MISSING, UNVERIFIED = "found", "missing", "unverified"

# Directories never scanned for evidence. Dot-directories are skipped too, except these.
_EVIDENCE_DOT_DIRS = frozenset({".github"})
_TEXT_EXTS = _SCAN_EXTS | frozenset({
    ".mjs", ".cjs", ".vue", ".svelte", ".go", ".rs", ".java",
    ".yml", ".yaml", ".toml", ".ini", ".cfg", ".env", ".example", ".tf",
})
_TEXT_SKIP_NAMES = frozenset({"package-lock.json", "yarn.lock", "pnpm-lock.yaml", "poetry.lock"})
_MAX_WALK_FILES = 20_000
_MAX_TEXT_FILES = 1_000

_VERSION_RE = re.compile(r"(?:[<>=!~^]=?\s*)?\bv?\d+(?:\.(?:\d+|x|\*))*\+?(?=\s|$)", re.I)
_PAREN_RE = re.compile(r"\([^)]*\)")
_PY_REQ_NAME_RE = re.compile(r"^\s*([A-Za-z0-9][A-Za-z0-9._-]*)")
_PY_IMPORT_RE = re.compile(r"^[ \t]*(?:from[ \t]+([\w.]+)[ \t]+import\b|import[ \t]+([\w.]+(?:[ \t]*,[ \t]*[\w.]+)*))", re.M)
_JS_IMPORT_RE = re.compile(
    r"""(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"\s]+)['"]"""
)


def _norm_pkg(name: str) -> str:
    """PEP 503 normalisation: Psycopg2_Binary -> psycopg2-binary."""
    return re.sub(r"[-_.]+", "-", name.strip()).lower()


def _js_package(spec: str) -> str | None:
    """'react-dom/client' -> 'react-dom', '@scope/pkg/x' -> '@scope/pkg', './x' -> None."""
    if spec.startswith((".", "/")) or (":" in spec and not spec.startswith("@")):
        return None
    parts = spec.split("/")
    if spec.startswith("@"):
        return "/".join(parts[:2]) if len(parts) >= 2 else None
    return parts[0]


def normalize_tech_name(item: str) -> str:
    """'Python 3.12+' -> 'python', 'Node.js >= 18' -> 'node.js', 'FastAPI (async)' -> 'fastapi'."""
    s = _PAREN_RE.sub(" ", str(item).lower())
    s = _VERSION_RE.sub(" ", s)
    s = re.sub(r"\s+", " ", s).strip(" \t,;:-")
    return s


def lookup_tech(item: str) -> tuple[str, dict] | None:
    """Return (key, entry) from the alias table for a spec item, or None if unknown."""
    from tech_aliases import TECH_ALIASES
    name = normalize_tech_name(item)
    if not name:
        return None
    for key, entry in TECH_ALIASES.items():
        if name == key or name in (entry.get("names") or []):
            return key, entry
    return None


def _word_pattern(term: str) -> re.Pattern:
    """Whole-word match that also works for terms with punctuation (node.js, c++)."""
    return re.compile(r"(?<![\w])" + re.escape(term) + r"(?![\w])", re.I)


def _parse_requirements(text: str) -> set[str]:
    out: set[str] = set()
    for line in text.splitlines():
        line = line.split("#", 1)[0].strip()
        if not line or line.startswith("-"):
            continue
        m = _PY_REQ_NAME_RE.match(line)
        if m:
            out.add(_norm_pkg(m.group(1)))
    return out


def _parse_pyproject(text: str) -> set[str]:
    try:
        import tomllib
        data = tomllib.loads(text)
    except Exception:
        return set()
    reqs: list[str] = []
    proj = data.get("project", {}) or {}
    reqs += list(proj.get("dependencies", []) or [])
    for group in (proj.get("optional-dependencies", {}) or {}).values():
        reqs += list(group or [])
    for group in (data.get("dependency-groups", {}) or {}).values():
        reqs += [r for r in (group or []) if isinstance(r, str)]
    out = _parse_requirements("\n".join(str(r) for r in reqs))
    poetry = (data.get("tool", {}) or {}).get("poetry", {}) or {}
    names = list((poetry.get("dependencies", {}) or {}).keys())
    names += list((poetry.get("dev-dependencies", {}) or {}).keys())
    for grp in (poetry.get("group", {}) or {}).values():
        names += list(((grp or {}).get("dependencies", {}) or {}).keys())
    out |= {_norm_pkg(n) for n in names if n.lower() != "python"}
    return out


def _parse_setup_py(text: str) -> set[str]:
    m = re.search(r"install_requires\s*=\s*\[(.*?)\]", text, re.S)
    if not m:
        return set()
    return _parse_requirements("\n".join(re.findall(r"""['"]([^'"]+)['"]""", m.group(1))))


def _parse_package_json_deps(text: str) -> set[str]:
    import json
    try:
        data = json.loads(text)
    except Exception:
        return set()
    out: set[str] = set()
    for key in ("dependencies", "devDependencies", "peerDependencies", "optionalDependencies"):
        deps = data.get(key)
        if isinstance(deps, dict):
            out |= {str(k).lower() for k in deps}
    return out


class ProjectEvidence:
    """
    Everything the tech checker looks at, collected once per project: dependency names from
    manifests (anywhere in the tree, so backend/requirements.txt and frontend/package.json
    count), file names and extensions, Python / JS import names, and readable text files.
    """

    def __init__(self, project_path: Path):
        self.root = Path(project_path)
        self.py_packages: dict[str, str] = {}    # normalised name -> manifest it came from
        self.npm_packages: dict[str, str] = {}
        self.rel_paths: list[str] = []           # posix, lower-case
        self.names: dict[str, str] = {}          # lower-case basename -> first rel path
        self.extensions: dict[str, str] = {}     # ".py" -> first rel path
        self.py_imports: dict[str, str] = {}     # top-level module -> file
        self.js_imports: dict[str, str] = {}     # package -> file
        self.texts: list[tuple[str, str]] = []   # (rel path, content)
        self._collect()

    def _collect(self) -> None:
        import os
        root = self.root
        text_candidates: list[tuple[str, Path]] = []
        count = 0
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = sorted(
                d for d in dirnames
                if d not in _SKIP_DIRS and (not d.startswith(".") or d in _EVIDENCE_DOT_DIRS)
            )
            for fname in sorted(filenames):
                count += 1
                if count > _MAX_WALK_FILES:
                    return self._read_texts(text_candidates)
                full = Path(dirpath) / fname
                rel = full.relative_to(root).as_posix()
                low = fname.lower()
                self.rel_paths.append(rel.lower())
                self.names.setdefault(low, rel)
                ext = Path(low).suffix
                if ext:
                    self.extensions.setdefault(ext, rel)
                self._read_manifest(low, full, rel)
                if (ext in _TEXT_EXTS or low.startswith(".env")) and low not in _TEXT_SKIP_NAMES:
                    text_candidates.append((rel, full))
        self._read_texts(text_candidates)

    def _read_manifest(self, low: str, full: Path, rel: str) -> None:
        if low.endswith(".txt") and low.startswith("requirements"):
            pkgs = _parse_requirements(_read_safe(full))
        elif low == "pyproject.toml":
            pkgs = _parse_pyproject(_read_safe(full))
        elif low == "setup.py":
            pkgs = _parse_setup_py(_read_safe(full))
        elif low == "package.json":
            for p in _parse_package_json_deps(_read_safe(full)):
                self.npm_packages.setdefault(p, rel)
            return
        else:
            return
        for p in pkgs:
            self.py_packages.setdefault(p, rel)

    def _read_texts(self, candidates: list[tuple[str, Path]]) -> None:
        # Source files first so the cap keeps code over config.
        candidates.sort(key=lambda c: (Path(c[0]).suffix not in _SCAN_EXTS, c[0]))
        for rel, full in candidates[:_MAX_TEXT_FILES]:
            try:
                if full.stat().st_size > _MAX_BYTES:
                    continue
            except OSError:
                continue
            content = _read_safe(full)
            self.texts.append((rel, content))
            ext = full.suffix.lower()
            if ext == ".py":
                for m in _PY_IMPORT_RE.finditer(content):
                    mods = [m.group(1)] if m.group(1) else m.group(2).split(",")
                    for mod in mods:
                        top = mod.strip().split(".")[0]
                        if top:
                            self.py_imports.setdefault(top, rel)
            elif ext in (".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".vue", ".svelte"):
                for m in _JS_IMPORT_RE.finditer(content):
                    pkg = _js_package(m.group(1))
                    if pkg:
                        self.js_imports.setdefault(pkg.lower(), rel)

    def find_file(self, patterns: list[str]) -> str | None:
        import fnmatch
        for pat in patterns:
            pat = pat.lower()
            if "/" in pat:
                for rel in self.rel_paths:
                    if fnmatch.fnmatchcase(rel, pat) or fnmatch.fnmatchcase(rel, "*/" + pat):
                        return rel
            elif any(ch in pat for ch in "*?["):
                for name, rel in self.names.items():
                    if fnmatch.fnmatchcase(name, pat):
                        return rel
            elif pat in self.names:
                return self.names[pat]
        return None

    def search_text(self, regex: re.Pattern) -> str | None:
        for rel, content in self.texts:
            if regex.search(content):
                return rel
        return None


def _known_evidence(entry: dict, ev: ProjectEvidence) -> str | None:
    """First piece of evidence for an alias-table entry, or None. Manifests before code."""
    for pkg in entry.get("py") or []:
        src = ev.py_packages.get(_norm_pkg(pkg))
        if src:
            return f"{src}: {pkg}"
    for pkg in entry.get("npm") or []:
        src = ev.npm_packages.get(pkg.lower())
        if src:
            return f"{src}: {pkg}"
    hit = ev.find_file(entry.get("files") or [])
    if hit:
        return hit
    for ext in entry.get("extensions") or []:
        src = ev.extensions.get(ext.lower())
        if src:
            return f"{ext} files ({src})"
    for mod in entry.get("py_imports") or []:
        src = ev.py_imports.get(mod)
        if src:
            return f"{src}: import {mod}"
    for mod in entry.get("js_imports") or []:
        src = ev.js_imports.get(mod.lower())
        if src:
            return f"{src}: import '{mod}'"
    for pat in entry.get("patterns") or []:
        src = ev.search_text(re.compile(pat, re.I | re.M))
        if src:
            return f"{src}: matches {pat}"
    return None


def check_tech(tech_name: str, project_path: Path, evidence: ProjectEvidence | None = None) -> dict:
    """
    Decide whether a project uses a technology. Returns
      {"tech", "known", "status", "evidence"}
    status is "found" / "missing" for technologies in the alias table, and always
    "unverified" for anything else; evidence then says whether a whole-word text match
    was seen ("text match in <file>") or not ("no text match").
    """
    ev = evidence or ProjectEvidence(project_path)
    hit = lookup_tech(tech_name)
    if hit is not None:
        key, entry = hit
        found = _known_evidence(entry, ev)
        return {
            "tech": tech_name, "known": True, "key": key,
            "status": FOUND if found else MISSING,
            "evidence": found or "no manifest, config, import or URL evidence",
        }
    term = normalize_tech_name(tech_name) or str(tech_name).strip().lower()
    src = ev.search_text(_word_pattern(term)) if term else None
    return {
        "tech": tech_name, "known": False, "key": None, "status": UNVERIFIED,
        "evidence": f"text match in {src}" if src else "no text match",
    }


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

        # 1 + 2. Required tech present / prohibited tech absent (20 pts each).
        # Only technologies in the alias table get a verdict; the rest are "unverified" and
        # left out of the score. If every listed item is unverified the category gets 10.
        evidence = ProjectEvidence(project_path) if (required or prohibited) else None
        tech_results: dict[str, dict] = {}

        req_found, req_missing, req_unverified = [], [], []
        for t in required:
            r = check_tech(t, project_path, evidence)
            tech_results[t] = r
            {FOUND: req_found, MISSING: req_missing}.get(r["status"], req_unverified).append(t)
        req_checked = len(req_found) + len(req_missing)
        if req_checked:
            breakdown["required_tech"] = round((len(req_found) / req_checked) * 20)
        else:
            breakdown["required_tech"] = 10  # nothing defined, or nothing verifiable
        breakdown["details"]["required_found"] = req_found
        breakdown["details"]["required_missing"] = req_missing
        breakdown["details"]["required_unverified"] = req_unverified

        proh_absent, proh_present, proh_unverified = [], [], []
        for t in prohibited:
            r = check_tech(t, project_path, evidence)
            tech_results[t] = r
            {FOUND: proh_present, MISSING: proh_absent}.get(r["status"], proh_unverified).append(t)
        proh_checked = len(proh_absent) + len(proh_present)
        if proh_checked:
            breakdown["prohibited_absent"] = round((len(proh_absent) / proh_checked) * 20)
        elif prohibited:
            breakdown["prohibited_absent"] = 10  # listed, but nothing verifiable
        else:
            breakdown["prohibited_absent"] = 20  # nothing prohibited, full score
        breakdown["details"]["prohibited_absent"] = proh_absent
        breakdown["details"]["prohibited_present"] = proh_present
        breakdown["details"]["prohibited_unverified"] = proh_unverified
        breakdown["details"]["tech_evidence"] = tech_results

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
