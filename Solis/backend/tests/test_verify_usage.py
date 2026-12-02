import pytest
from sqlalchemy import select, update

import database
import usage
from conftest import TEST_PLATFORM_KEY, groq_error

BODY = {"requirement": "add two numbers", "code": "def add(a, b):\n    return a + b\n"}


def count(client, user):
    return client.get("/api/profile", headers=user["headers"]).json()["usage_count"]


def test_success_consumes_one_free_use(client, user, groq_calls):
    res = client.post("/api/verify", json=BODY, headers=user["headers"])
    assert res.status_code == 200 and res.json()["id"]
    assert count(client, user) == 1
    assert groq_calls["keys"] == [TEST_PLATFORM_KEY]


@pytest.mark.parametrize("status", [429, 500, 401])
def test_groq_failure_consumes_nothing(client, user, groq_calls, status):
    groq_calls["fail"] = groq_error(status)
    res = client.post("/api/verify", json=BODY, headers=user["headers"])
    assert res.status_code >= 400
    assert count(client, user) == 0
    hist = client.get("/api/verifications", headers=user["headers"]).json()["verifications"]
    assert hist == []


def test_bad_model_output_consumes_nothing(client, user, groq_calls):
    groq_calls["fail"] = ValueError("Could not parse verification result. Please try again.")
    res = client.post("/api/verify", json=BODY, headers=user["headers"])
    assert res.status_code == 503
    assert count(client, user) == 0


def test_platform_429_is_friendly_with_byok_hint(client, user, groq_calls):
    groq_calls["fail"] = groq_error(429)
    res = client.post("/api/verify", json=BODY, headers=user["headers"])
    assert res.status_code == 429
    detail = res.json()["detail"]
    assert detail["error"] == "free_capacity_busy"
    assert detail["message"] == ("Free capacity is busy right now. Try again in a minute, "
                                 "or add your own Groq key for instant access.")


def test_own_key_429_says_their_key(client, user, groq_calls):
    client.patch("/api/profile", json={"groq_api_key": "gsk_user_own_key_123"}, headers=user["headers"])
    groq_calls["fail"] = groq_error(429)
    res = client.post("/api/verify", json=BODY, headers=user["headers"])
    assert res.status_code == 429
    assert res.json()["detail"]["error"] == "own_key_rate_limited"
    assert "Your Groq key" in res.json()["detail"]["message"]


def test_correction_prompt_failure_and_success_never_charge(client, user, groq_calls):
    issues = {"requirement_breakdown": [{"requirement": "x", "status": "missing", "note": "n"}],
              "danger_flags": [], "completeness_issues": []}
    body = {**BODY, "issues": issues}
    groq_calls["fail"] = groq_error(429)
    res = client.post("/api/generate-correction-prompt", json=body, headers=user["headers"])
    assert res.status_code == 429 and res.json()["detail"]["error"] == "free_capacity_busy"
    groq_calls["fail"] = None
    res = client.post("/api/generate-correction-prompt", json=body, headers=user["headers"])
    assert res.status_code == 200 and res.json()["correction_prompt"]
    assert count(client, user) == 0


def test_51st_free_use_requires_byok(client, user, groq_calls):
    for i in range(usage.FREE_LIMIT):
        assert client.post("/api/verify", json=BODY, headers=user["headers"]).status_code == 200, i
    assert count(client, user) == usage.FREE_LIMIT
    res = client.post("/api/verify", json=BODY, headers=user["headers"])
    assert res.status_code == 402
    assert res.json()["detail"]["error"] == "usage_limit_reached"
    assert len(groq_calls["keys"]) == usage.FREE_LIMIT  # the 51st never reached Groq

    # With their own key they continue, and the free count no longer moves.
    client.patch("/api/profile", json={"groq_api_key": "gsk_mine_after_limit"}, headers=user["headers"])
    assert client.post("/api/verify", json=BODY, headers=user["headers"]).status_code == 200
    assert groq_calls["keys"][-1] == "gsk_mine_after_limit"
    assert count(client, user) == usage.FREE_LIMIT


def test_byok_key_encrypted_masked_and_decrypted_for_calls(client, user, groq_calls):
    plain = "gsk_super_secret_user_key_0123456789"
    assert client.patch("/api/profile", json={"groq_api_key": plain}, headers=user["headers"]).status_code == 200

    with database.connect() as conn:
        raw = conn.execute(select(database.users.c.groq_api_key)
                           .where(database.users.c.id == user["id"])).scalar_one()
    assert raw != plain and plain not in raw and raw.startswith("enc:v1:")

    me = client.get("/api/profile", headers=user["headers"])
    assert me.json()["has_groq_key"] is True
    assert plain not in me.text and raw not in me.text

    assert client.post("/api/verify", json=BODY, headers=user["headers"]).status_code == 200
    assert groq_calls["keys"] == [plain]
    assert count(client, user) == 0  # own key never uses the free tier


def test_legacy_plaintext_key_is_encrypted_when_read(client, user):
    with database.connect() as conn:
        conn.execute(update(database.users).where(database.users.c.id == user["id"])
                     .values(groq_api_key="gsk_legacy_plaintext"))
    client.get("/api/profile", headers=user["headers"])
    with database.connect() as conn:
        raw = conn.execute(select(database.users.c.groq_api_key)
                           .where(database.users.c.id == user["id"])).scalar_one()
    assert raw.startswith("enc:v1:") and "gsk_legacy_plaintext" not in raw


def test_usage_breakdown_ignores_downloads(client, user, groq_calls):
    client.post("/api/verify", json=BODY, headers=user["headers"])
    usage.log_usage_event(user["id"], "optima_download")
    assert client.get("/api/usage/breakdown", headers=user["headers"]).json() == {"veritas": 1, "optima": 0}
    days = client.get("/api/usage/calendar", headers=user["headers"]).json()["days"]
    assert sum(d["count"] for d in days) == 1
