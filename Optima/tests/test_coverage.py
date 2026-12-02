"""
Tests for the spec_coverage_report technology checker (spec_intelligence.check_tech and the
alias table in tech_aliases.py).

Each test builds a small throwaway project in a temp folder, so nothing here depends on the
Optima repo's own files.

Run:  python tests/test_coverage.py      (or: pytest tests/test_coverage.py)
"""
from __future__ import annotations

import atexit
import json
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import spec_intelligence as si  # noqa: E402
from tech_aliases import TECH_ALIASES  # noqa: E402


def _project(files: dict[str, str]) -> Path:
    root = Path(tempfile.mkdtemp(prefix="optima_cov_"))
    atexit.register(shutil.rmtree, root, True)
    for rel, content in files.items():
        p = root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content, encoding="utf-8")
    return root


def _status(tech: str, files: dict[str, str]) -> str:
    return si.check_tech(tech, _project(files))["status"]


# --- True positives -----------------------------------------------------------------------

def test_postgresql_from_psycopg2_binary_requirement():
    assert _status("PostgreSQL", {"requirements.txt": "psycopg2_binary==2.9.9\n"}) == "found"


def test_postgresql_from_asyncpg_in_pyproject():
    pyproject = '[project]\nname = "x"\ndependencies = ["asyncpg>=0.29", "fastapi"]\n'
    assert _status("postgres", {"pyproject.toml": pyproject}) == "found"


def test_postgresql_from_connection_url():
    files = {"app/db.py": 'URL = "postgresql+asyncpg://u:p@localhost/db"\n'}
    assert _status("PostgreSQL 15", files) == "found"


def test_docker_compose_from_compose_yaml():
    assert _status("docker-compose", {"deploy/compose.yaml": "services: {}\n"}) == "found"
    assert _status("Docker Compose", {"docker-compose.yml": "services: {}\n"}) == "found"


def test_docker_from_dockerfile_variant():
    assert _status("Docker", {"Dockerfile.dev": "FROM python:3.12\n"}) == "found"


def test_fastapi_from_import_only():
    assert _status("FastAPI", {"main.py": "from fastapi import FastAPI\napp = FastAPI()\n"}) == "found"


def test_fastapi_from_dependency_only():
    assert _status("fastapi", {"backend/requirements.txt": "fastapi[standard]~=0.115\n"}) == "found"


def test_react_from_nested_package_json():
    pkg = json.dumps({"dependencies": {"react": "^18.3.0", "react-dom": "^18.3.0"}})
    assert _status("React 18", {"frontend/package.json": pkg}) == "found"


def test_versions_and_parentheses_are_stripped():
    files = {"tool.py": "print('hi')\n", "package.json": json.dumps({"engines": {"node": ">=18"}})}
    assert _status("Python 3.12+", files) == "found"
    assert _status("Node.js >= 18", files) == "found"
    assert _status("Python (CPython)", files) == "found"


# --- False-positive traps -----------------------------------------------------------------

def test_go_does_not_match_google():
    files = {
        "requirements.txt": "google-auth==2.0\n",
        "auth.py": "import google.auth\n# go to google.com\n",
    }
    assert _status("Go", files) == "missing"


def test_react_does_not_match_reactive():
    files = {
        "package.json": json.dumps({"dependencies": {"reactive-db": "1.0.0", "rxjs": "7"}}),
        "src/store.js": "import { reactive } from 'reactive-db';\nconst reactiveState = reactive({});\n",
    }
    assert _status("React", files) == "missing"


def test_express_does_not_match_expression():
    files = {
        "package.json": json.dumps({"dependencies": {"regular-expression-parser": "1.0.0"}}),
        "src/parse.ts": "const expression = /a+/; // express the expression\n",
    }
    assert _status("Express", files) == "missing"


def test_postgres_mentioned_in_prose_is_not_usage():
    files = {
        "README.md": "We plan to move to PostgreSQL later.\n",
        "db.py": "# TODO: switch to postgresql\nimport sqlite3\n",
    }
    assert _status("PostgreSQL", files) == "missing"


def test_react_dom_alone_is_not_react():
    files = {"src/a.js": "import { render } from 'react-dom-lite';\n"}
    assert _status("react", files) == "missing"


# --- Unknown technologies -----------------------------------------------------------------

def test_unknown_tech_is_unverified_not_missing():
    r = si.check_tech("Frobnicator", _project({"main.py": "print('nothing here')\n"}))
    assert r["known"] is False
    assert r["status"] == "unverified"
    assert r["evidence"] == "no text match"


def test_unknown_tech_word_boundary_text_match():
    root = _project({"main.py": "# uses the stdio transport\n", "other.py": "stdiotransport = 1\n"})
    r = si.check_tech("stdio transport", root)
    assert r["status"] == "unverified"
    assert r["evidence"] == "text match in main.py"
    # A word inside a longer word is not a match.
    r2 = si.check_tech("frob", _project({"main.py": "frobnicate()\n"}))
    assert r2["evidence"] == "no text match"


# --- Scoring --------------------------------------------------------------------------------

def test_score_ignores_unverified_and_penalises_known_prohibited():
    spec = {
        "tech_stack": {
            "required": ["Python 3.12+", "PostgreSQL", "stdio transport"],
            "prohibited": ["Django", "blocking I/O in handlers"],
        }
    }
    root = _project({
        "requirements.txt": "psycopg[binary]\nDjango==5.0\n",
        "app.py": "import django\n",
    })
    bd = si.calculate_coverage_score(spec, root)
    d = bd["details"]
    assert d["required_found"] == ["Python 3.12+", "PostgreSQL"]
    assert d["required_missing"] == []
    assert d["required_unverified"] == ["stdio transport"]
    assert bd["required_tech"] == 20
    assert d["prohibited_present"] == ["Django"]
    assert d["prohibited_unverified"] == ["blocking I/O in handlers"]
    assert bd["prohibited_absent"] == 0


def test_all_unverified_gets_partial_credit():
    spec = {"tech_stack": {"required": ["Frobnicator"], "prohibited": ["Quuxlang"]}}
    bd = si.calculate_coverage_score(spec, _project({"a.py": "x = 1\n"}))
    assert bd["required_tech"] == 10
    assert bd["prohibited_absent"] == 10


def test_alias_table_shape():
    allowed = {"names", "py", "npm", "py_imports", "js_imports", "files", "extensions", "patterns"}
    seen: dict[str, str] = {}
    for key, entry in TECH_ALIASES.items():
        assert set(entry) <= allowed, f"{key}: unknown keys {set(entry) - allowed}"
        assert entry.get("names"), f"{key}: needs names"
        for name in [key, *entry["names"]]:
            assert name == name.lower(), f"{key}: name {name!r} must be lower-case"
            assert seen.setdefault(name, key) == key, f"name {name!r} used by {seen[name]} and {key}"


if __name__ == "__main__":
    tests = [(n, fn) for n, fn in sorted(globals().items()) if n.startswith("test_") and callable(fn)]
    failed = 0
    for name, fn in tests:
        try:
            fn()
            print(f"PASS {name}")
        except Exception as e:  # noqa: BLE001
            failed += 1
            print(f"FAIL {name}: {e!r}")
    print(f"\n{len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
