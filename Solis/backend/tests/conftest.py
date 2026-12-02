"""Test setup: a throwaway database, test secrets, Groq mocked. Never reads backend/.env.

Default: a fresh temporary SQLite file per test.
Postgres: set SOLIS_TEST_DATABASE_URL to an EMPTY database (e.g. a Neon branch made for tests).
The suite refuses to run if that database already holds users, because it deletes all rows
between tests.
"""
import os
import sys
from pathlib import Path

import pytest
from cryptography.fernet import Fernet

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

TEST_JWT_SECRET = "test-secret-" + "x" * 40
TEST_PLATFORM_KEY = "test-platform-groq-key"

# Environment must be in place before main is imported.
os.environ["SOLIS_SKIP_DOTENV"] = "1"
os.environ["SOLIS_AUTO_INIT_DB"] = "1"
os.environ["JWT_SECRET"] = TEST_JWT_SECRET
os.environ["SOLIS_ENCRYPTION_KEY"] = Fernet.generate_key().decode()
os.environ["SOLIS_GROQ_API_KEY"] = TEST_PLATFORM_KEY
for var in ("VERCEL", "SOLIS_ENV", "SOLIS_ALLOWED_ORIGINS", "SOLIS_FEEDBACK_EMAIL",
            "SOLIS_FEEDBACK_EMAIL_APP_PASSWORD", "SOLIS_GROQ_MODEL"):
    os.environ.pop(var, None)

PG_URL = os.environ.get("SOLIS_TEST_DATABASE_URL", "").strip()
if PG_URL:
    os.environ["DATABASE_URL"] = PG_URL
else:
    import tempfile
    os.environ["DATABASE_URL"] = "sqlite:///" + (Path(tempfile.mkdtemp()) / "import.db").as_posix()

import database  # noqa: E402
import main  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402


def backend_name() -> str:
    return "postgres" if PG_URL else "sqlite"


@pytest.fixture(scope="session", autouse=True)
def _guard_postgres():
    if PG_URL:
        database.ensure_schema()
        with database.connect() as conn:
            n = conn.execute(database.users.select().with_only_columns(database.users.c.id).limit(1)).first()
        if n is not None:
            pytest.exit("SOLIS_TEST_DATABASE_URL already contains users. Point it at an empty test "
                        "database/branch; the suite deletes all rows.", returncode=2)
    yield


@pytest.fixture(autouse=True)
def fresh_db(tmp_path, monkeypatch):
    if PG_URL:
        with database.connect() as conn:
            for table in reversed(database.metadata.sorted_tables):
                conn.execute(table.delete())
    else:
        monkeypatch.setenv("DATABASE_URL", "sqlite:///" + (tmp_path / "solis_test.db").as_posix())
        database.ensure_schema()
    yield


@pytest.fixture
def client():
    with TestClient(main.app) as c:
        yield c


_counter = {"n": 0}


def register(client, email=None, password="correct-horse-1", ip=None, **extra):
    _counter["n"] += 1
    n = _counter["n"]
    body = {
        "name": f"Test User {n}",
        "username": f"tester{n}",
        "email": email or f"tester{n}@example.com",
        "password": password,
        "experience_level": "beginner",
    }
    body.update(extra)
    headers = {"x-real-ip": ip or f"10.0.0.{n % 250}"}
    return client.post("/api/auth/register", json=body, headers=headers)


@pytest.fixture
def user(client):
    """A registered user: dict with email, password, token, headers."""
    res = register(client)
    assert res.status_code == 200, res.text
    token = res.json()["access_token"]
    me = client.get("/api/profile", headers={"Authorization": f"Bearer {token}"}).json()
    return {
        "id": me["id"],
        "email": me["email"],
        "password": "correct-horse-1",
        "token": token,
        "headers": {"Authorization": f"Bearer {token}"},
    }


SAMPLE_RESULT = {
    "summary": "Looks fine.",
    "overall_score": 80,
    "detected_language": "python",
    "requirement_breakdown": [{"requirement": "add numbers", "status": "partial", "note": "no input checks"}],
    "danger_flags": [],
    "completeness_issues": [],
}


@pytest.fixture
def groq_calls(monkeypatch):
    """Mock Groq: records the api_key of each call; set .fail to an exception to make calls fail."""
    import copy

    import verification_engine

    state = {"keys": [], "fail": None}

    def fake_analyze(requirement, code, api_key):
        state["keys"].append(api_key)
        if state["fail"] is not None:
            raise state["fail"]
        return copy.deepcopy(SAMPLE_RESULT)

    def fake_correction(requirement, code, issues, api_key):
        state["keys"].append(api_key)
        if state["fail"] is not None:
            raise state["fail"]
        return "Please fix the input checks."

    monkeypatch.setattr(verification_engine, "analyze", fake_analyze)
    monkeypatch.setattr(verification_engine, "generate_correction_prompt", fake_correction)
    return state


def groq_error(status: int):
    import httpx
    from groq import APIStatusError, InternalServerError, RateLimitError

    request = httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions")
    response = httpx.Response(status, request=request)
    cls = {429: RateLimitError, 500: InternalServerError}.get(status, APIStatusError)
    return cls(f"mocked {status}", response=response, body=None)
