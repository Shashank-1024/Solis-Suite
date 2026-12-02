from sqlalchemy import func, select

import database
from conftest import register


def test_register_login_profile_roundtrip(client):
    res = register(client, email="Alice@Example.com", password="s3cret-pass")
    assert res.status_code == 200
    token = res.json()["access_token"]
    h = {"Authorization": f"Bearer {token}"}

    me = client.get("/api/profile", headers=h).json()
    assert me["email"] == "alice@example.com"
    assert me["usage_count"] == 0 and me["has_groq_key"] is False
    assert "password_hash" not in me and "groq_api_key" not in me

    # Email is case-insensitive at login.
    res = client.post("/api/auth/login", json={"email": "ALICE@example.com", "password": "s3cret-pass"})
    assert res.status_code == 200 and res.json()["access_token"]

    res = client.post("/api/auth/login", json={"email": "alice@example.com", "password": "wrong-pass"})
    assert res.status_code == 401


def test_register_rejects_duplicates_and_weak_input(client):
    assert register(client, email="dup@example.com").status_code == 200
    assert register(client, email="dup@example.com").status_code == 400
    res = register(client, password="short")
    assert res.status_code == 422
    assert "short" not in res.text  # submitted input is never echoed back
    assert register(client, experience_level="wizard").status_code == 422


def test_profile_requires_auth(client):
    assert client.get("/api/profile").status_code == 401
    assert client.get("/api/profile", headers={"Authorization": "Bearer nonsense"}).status_code == 401


def test_patch_profile(client, user):
    res = client.patch("/api/profile", json={"name": "New Name", "experience_level": "expert"}, headers=user["headers"])
    assert res.status_code == 200
    me = client.get("/api/profile", headers=user["headers"]).json()
    assert me["name"] == "New Name" and me["experience_level"] == "expert"

    other = register(client).json()["access_token"]
    other_name = client.get("/api/profile", headers={"Authorization": f"Bearer {other}"}).json()["username"]
    res = client.patch("/api/profile", json={"username": other_name}, headers=user["headers"])
    assert res.status_code == 400


def test_delete_account_removes_everything(client, user, groq_calls):
    h = user["headers"]
    assert client.post("/api/verify", json={"requirement": "add", "code": "def add(a,b): return a+b"}, headers=h).status_code == 200
    with database.connect() as conn:
        assert conn.execute(select(func.count()).select_from(database.usage_events)
                            .where(database.usage_events.c.user_id == user["id"])).scalar_one() == 1
        assert conn.execute(select(func.count()).select_from(database.verifications)
                            .where(database.verifications.c.user_id == user["id"])).scalar_one() == 1

    assert client.delete("/api/profile", headers=h).json() == {"status": "deleted"}

    with database.connect() as conn:
        for table in (database.usage_events, database.verifications):
            assert conn.execute(select(func.count()).select_from(table)
                                .where(table.c.user_id == user["id"])).scalar_one() == 0
        assert conn.execute(select(func.count()).select_from(database.users)
                            .where(database.users.c.id == user["id"])).scalar_one() == 0
    assert client.get("/api/profile", headers=h).status_code == 401


def test_health(client):
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok", "database": "ok"}


def test_security_headers_on_api(client):
    res = client.get("/api/health")
    assert res.headers["x-content-type-options"] == "nosniff"
    assert res.headers["x-frame-options"] == "DENY"
    assert res.headers["referrer-policy"] == "strict-origin-when-cross-origin"
    assert "camera=()" in res.headers["permissions-policy"]


def test_cors_dev_allows_only_localhost(client):
    ok = client.options("/api/health", headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"})
    assert ok.headers.get("access-control-allow-origin") == "http://localhost:5173"
    bad = client.options("/api/health", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"})
    assert bad.headers.get("access-control-allow-origin") is None


def test_unhandled_errors_are_generic(client, user, monkeypatch):
    import usage

    def boom(*a, **k):
        raise RuntimeError("SELECT secret FROM users -- password=hunter2")

    monkeypatch.setattr(usage, "get_user_profile", boom)
    monkeypatch.setattr(usage, "get_groq_key_for_user", boom)
    res = client.post("/api/verify", json={"requirement": "x", "code": "y"}, headers=user["headers"])
    assert res.status_code == 500
    assert "SELECT" not in res.text and "hunter2" not in res.text and "Traceback" not in res.text


def test_unexpected_exception_returns_generic_500(user, monkeypatch):
    from fastapi.testclient import TestClient

    import auth
    import main

    def boom(_user_id):
        raise RuntimeError("psycopg.OperationalError: password authentication failed for postgres://u:pw@host/db")

    monkeypatch.setattr(auth, "get_user", boom)
    with TestClient(main.app, raise_server_exceptions=False) as c:
        res = c.get("/api/profile", headers=user["headers"])
    assert res.status_code == 500
    assert res.json() == {"detail": "Something went wrong on our side. Please try again."}
    assert "postgres://" not in res.text and "Traceback" not in res.text
