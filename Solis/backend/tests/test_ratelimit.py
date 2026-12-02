from conftest import register


def login(client, email, password, ip="1.2.3.4"):
    return client.post("/api/auth/login", json={"email": email, "password": password}, headers={"x-real-ip": ip})


def test_login_limit_per_email_triggers(client, user):
    for _ in range(5):
        assert login(client, user["email"], "wrong-password").status_code == 401
    res = login(client, user["email"], user["password"])  # even the right password is blocked now
    assert res.status_code == 429
    assert "Too many login attempts" in res.json()["detail"]
    assert int(res.headers["retry-after"]) > 0
    # Another IP is still blocked for this email.
    assert login(client, user["email"], user["password"], ip="9.9.9.9").status_code == 429


def test_successful_login_resets_email_counter(client, user):
    for _ in range(4):
        assert login(client, user["email"], "wrong-password").status_code == 401
    assert login(client, user["email"], user["password"]).status_code == 200
    for _ in range(4):
        assert login(client, user["email"], "wrong-password").status_code == 401
    assert login(client, user["email"], user["password"]).status_code == 200


def test_login_limit_per_ip(client):
    for i in range(20):
        assert login(client, f"nobody{i}@example.com", "x", ip="5.5.5.5").status_code == 401
    assert login(client, "someone-else@example.com", "x", ip="5.5.5.5").status_code == 429
    assert login(client, "someone-else@example.com", "x", ip="6.6.6.6").status_code == 401


def test_register_limit_per_ip(client):
    for _ in range(5):
        assert register(client, ip="7.7.7.7").status_code == 200
    res = register(client, ip="7.7.7.7")
    assert res.status_code == 429 and "Too many sign-up attempts" in res.json()["detail"]
    assert register(client, ip="8.8.8.8").status_code == 200
