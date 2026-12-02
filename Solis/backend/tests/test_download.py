from datetime import datetime, timedelta, timezone

import pytest
from jose import jwt

import auth
import main
from conftest import TEST_JWT_SECRET


@pytest.fixture(autouse=True)
def fake_zip(tmp_path, monkeypatch):
    import zipfile
    z = tmp_path / "optima.zip"
    with zipfile.ZipFile(z, "w") as f:
        f.writestr("Optima/VERSION", "Optima 9.8.7\n")
        f.writestr("Optima/README.md", "hello")
    monkeypatch.setattr(main, "OPTIMA_ZIP", z)
    return z


def get_token(client, user):
    res = client.post("/api/optima/download-token", headers=user["headers"])
    assert res.status_code == 200
    return res.json()


def test_download_works_when_logged_in(client, user):
    data = get_token(client, user)
    assert data["expires_in"] == 60
    res = client.get(data["url"])
    assert res.status_code == 200
    assert res.headers["content-type"] == "application/zip"
    assert res.headers["content-disposition"] == 'attachment; filename="optima-9.8.7.zip"'
    assert res.content[:2] == b"PK"
    payload = jwt.get_unverified_claims(data["token"])
    assert payload["purpose"] == "optima-download" and payload["sub"] == user["id"]
    assert payload["exp"] - payload["iat"] == 60


def test_download_event_not_counted_as_usage(client, user):
    client.get(get_token(client, user)["url"])
    assert client.get("/api/usage/breakdown", headers=user["headers"]).json() == {"veritas": 0, "optima": 0}


def test_token_requires_login(client):
    assert client.post("/api/optima/download-token").status_code == 401


def test_missing_token(client):
    res = client.get("/api/optima/download")
    assert res.status_code == 401 and "missing" in res.json()["detail"].lower()


def test_expired_token(client, user):
    past = datetime.now(timezone.utc) - timedelta(seconds=120)
    token = jwt.encode({"sub": user["id"], "purpose": "optima-download", "iat": int(past.timestamp()),
                        "exp": past + timedelta(seconds=60)}, TEST_JWT_SECRET, algorithm="HS256")
    res = client.get(f"/api/optima/download?token={token}")
    assert res.status_code == 401 and "expired" in res.json()["detail"].lower()


def test_tampered_token(client, user):
    token = get_token(client, user)["token"]
    head, body, sig = token.split(".")
    bad_sig = token[:-2] + ("AA" if not token.endswith("AA") else "BB")
    assert client.get(f"/api/optima/download?token={bad_sig}").status_code == 401
    # Claims changed (different user id), signature kept.
    import base64, json
    claims = json.loads(base64.urlsafe_b64decode(body + "=="))
    claims["sub"] = "someone-else"
    forged_body = base64.urlsafe_b64encode(json.dumps(claims).encode()).rstrip(b"=").decode()
    assert client.get(f"/api/optima/download?token={head}.{forged_body}.{sig}").status_code == 401
    # Signed with another secret.
    other = jwt.encode({"sub": user["id"], "purpose": "optima-download",
                        "exp": datetime.now(timezone.utc) + timedelta(seconds=60)}, "another-secret" * 4, algorithm="HS256")
    assert client.get(f"/api/optima/download?token={other}").status_code == 401


def test_wrong_purpose(client, user):
    # A session token is not a download token...
    assert client.get(f"/api/optima/download?token={user['token']}").status_code == 401
    token = jwt.encode({"sub": user["id"], "purpose": "something-else",
                        "exp": datetime.now(timezone.utc) + timedelta(seconds=60)}, TEST_JWT_SECRET, algorithm="HS256")
    assert client.get(f"/api/optima/download?token={token}").status_code == 401
    # ...and a download token is not a session.
    dl = get_token(client, user)["token"]
    assert client.get("/api/profile", headers={"Authorization": f"Bearer {dl}"}).status_code == 401


def test_token_of_deleted_user_rejected(client, user):
    url = get_token(client, user)["url"]
    client.delete("/api/profile", headers=user["headers"])
    assert client.get(url).status_code == 401


def test_info_reports_version(client):
    assert client.get("/api/optima/info").json() == {"available": True, "version": "9.8.7"}


def test_no_static_zip_routes(client):
    for path in ("/downloads/optima.zip", "/optima.zip", "/assets/optima.zip", "/api/assets/optima.zip",
                 "/backend/assets/optima.zip", "/api/optima.zip"):
        assert client.get(path).status_code == 404, path
