"""Production startup refuses missing or weak secrets. Each case imports main in a fresh process."""
import os
import subprocess
import sys
from pathlib import Path

import pytest
from cryptography.fernet import Fernet

BACKEND = Path(__file__).resolve().parent.parent
STRONG = "p" * 48


def start(env_overrides: dict) -> subprocess.CompletedProcess:
    env = {k: v for k, v in os.environ.items()
           if k not in ("JWT_SECRET", "SOLIS_ENCRYPTION_KEY", "VERCEL", "SOLIS_ENV", "SOLIS_AUTO_INIT_DB")}
    env["SOLIS_SKIP_DOTENV"] = "1"
    env.update(env_overrides)
    return subprocess.run([sys.executable, "-c", "import main"], cwd=BACKEND, env=env,
                          capture_output=True, text=True, timeout=120)


@pytest.mark.parametrize("flag", [{"SOLIS_ENV": "production"}, {"VERCEL": "1"}])
@pytest.mark.parametrize("jwt_secret, problem", [
    (None, "JWT_SECRET is not set"),
    ("too-short-secret", "shorter than 32"),
    ("change-this-in-production", "placeholder/default"),
])
def test_refuses_bad_jwt_secret(flag, jwt_secret, problem):
    env = {**flag, "SOLIS_ENCRYPTION_KEY": Fernet.generate_key().decode()}
    if jwt_secret is not None:
        env["JWT_SECRET"] = jwt_secret
    r = start(env)
    assert r.returncode != 0
    assert "ConfigError" in r.stderr and problem in r.stderr
    if jwt_secret:
        assert jwt_secret not in r.stderr  # the value itself is never printed


def test_refuses_missing_encryption_key():
    r = start({"SOLIS_ENV": "production", "JWT_SECRET": STRONG})
    assert r.returncode != 0 and "SOLIS_ENCRYPTION_KEY is not set" in r.stderr


def test_refuses_invalid_encryption_key():
    r = start({"SOLIS_ENV": "production", "JWT_SECRET": STRONG, "SOLIS_ENCRYPTION_KEY": "not-a-fernet-key"})
    assert r.returncode != 0 and "not a valid Fernet key" in r.stderr


def test_starts_with_strong_config():
    r = start({"SOLIS_ENV": "production", "JWT_SECRET": STRONG,
               "SOLIS_ENCRYPTION_KEY": Fernet.generate_key().decode(), "SOLIS_AUTO_INIT_DB": "1"})
    assert r.returncode == 0, r.stderr[-2000:]


def test_dev_mode_starts_with_defaults_and_warns():
    r = start({})
    assert r.returncode == 0, r.stderr[-2000:]
    assert "Development mode" in r.stderr
