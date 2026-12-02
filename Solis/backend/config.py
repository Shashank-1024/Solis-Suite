"""Runtime configuration and production safety checks.

Production mode is on when SOLIS_ENV=production or when running on Vercel (VERCEL=1, which
Vercel sets for production and preview deployments). In production the app refuses to start
without a strong JWT_SECRET and a SOLIS_ENCRYPTION_KEY. Locally, dev defaults are used with a
warning so `python main.py` keeps working.

Nothing here ever prints or logs a secret value, only whether it is set.
"""
import logging
import os

log = logging.getLogger("solis.config")

DEV_JWT_SECRET = "change-this-in-production"
MIN_JWT_SECRET_LENGTH = 32
# Values that are obviously placeholders (from older .env.example files or docs).
WEAK_JWT_SECRETS = {
    DEV_JWT_SECRET,
    "generate_a_long_random_string_here",
    "secret",
    "changeme",
}

DEV_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"]


class ConfigError(RuntimeError):
    """Raised at startup when production configuration is missing or unsafe."""


def is_production() -> bool:
    return (
        os.environ.get("SOLIS_ENV", "").strip().lower() == "production"
        or os.environ.get("VERCEL", "").strip() == "1"
    )


def jwt_secret() -> str:
    value = os.environ.get("JWT_SECRET", "").strip()
    return value or DEV_JWT_SECRET


def encryption_key() -> str | None:
    value = os.environ.get("SOLIS_ENCRYPTION_KEY", "").strip()
    return value or None


def allowed_origins() -> list[str]:
    """CORS origins. The app is same-origin on Vercel, so this only matters for other origins."""
    raw = os.environ.get("SOLIS_ALLOWED_ORIGINS", "").strip()
    if raw:
        return [o.strip().rstrip("/") for o in raw.split(",") if o.strip()]
    if is_production():
        # Default to the deployment's own production domain (set by Vercel), nothing else.
        host = os.environ.get("VERCEL_PROJECT_PRODUCTION_URL", "").strip()
        return [f"https://{host}"] if host else []
    return list(DEV_ORIGINS)


def validate() -> None:
    """Fail fast in production; warn in development. Call once at startup."""
    problems = []
    secret = os.environ.get("JWT_SECRET", "").strip()
    if not secret:
        problems.append("JWT_SECRET is not set")
    elif secret in WEAK_JWT_SECRETS:
        problems.append("JWT_SECRET is a placeholder/default value")
    elif len(secret) < MIN_JWT_SECRET_LENGTH:
        problems.append(f"JWT_SECRET is shorter than {MIN_JWT_SECRET_LENGTH} characters")

    key = encryption_key()
    if not key:
        problems.append("SOLIS_ENCRYPTION_KEY is not set")
    else:
        # Import here so config has no hard dependency at module import time.
        from cryptography.fernet import Fernet
        try:
            Fernet(key.encode())
        except Exception:
            problems.append("SOLIS_ENCRYPTION_KEY is not a valid Fernet key")

    if not problems:
        return
    if is_production():
        raise ConfigError("Refusing to start in production: " + "; ".join(problems) + ". See DEPLOY.md.")
    for p in problems:
        log.warning("Development mode: %s (a development default is used; never deploy like this).", p)
