"""Login / register rate limiting, stored in the database (serverless functions share no memory).

Limits, per 15-minute window:
- login:    5 failed attempts per email, 20 failed attempts per IP
- register: 5 attempts per email, 5 attempts per IP (every attempt counts, successful or not)

A successful login clears the email's failed-login counter. Emails and IPs are stored as an
HMAC (keyed with JWT_SECRET), never in the clear. Rows older than a day are deleted as we go.
"""
import hashlib
import hmac
from datetime import timedelta
from math import ceil

from fastapi import HTTPException, Request
from sqlalchemy import and_, delete, func, insert, select

import config
from database import as_utc, auth_attempts, connect, utcnow

WINDOW = timedelta(minutes=15)
LIMITS = {
    ("login", "email"): 5,
    ("login", "ip"): 20,
    ("register", "email"): 5,
    ("register", "ip"): 5,
}


def client_ip(request: Request) -> str:
    # On Vercel, x-real-ip / x-forwarded-for are set by the platform (client values are overwritten).
    for header in ("x-real-ip", "x-forwarded-for"):
        value = request.headers.get(header, "")
        if value:
            return value.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _key(value: str) -> str:
    return hmac.new(config.jwt_secret().encode(), value.strip().lower().encode(), hashlib.sha256).hexdigest()


def _keys(email: str, ip: str) -> dict[str, str]:
    return {"email": _key(email), "ip": _key(ip)}


def check(action: str, email: str, ip: str) -> None:
    """Raise 429 if this email or IP is over the limit for `action`."""
    now = utcnow()
    since = now - WINDOW
    with connect() as conn:
        for key_type, key in _keys(email, ip).items():
            conds = [
                auth_attempts.c.action == action,
                auth_attempts.c.key_type == key_type,
                auth_attempts.c.key == key,
                auth_attempts.c.created_at >= since,
            ]
            if action == "login":
                conds.append(auth_attempts.c.success.is_(False))
            count, oldest = conn.execute(
                select(func.count(), func.min(auth_attempts.c.created_at)).where(and_(*conds))
            ).one()
            if count >= LIMITS[(action, key_type)]:
                retry = max(1, ceil(((as_utc(oldest) + WINDOW) - now).total_seconds())) if oldest else 60
                minutes = max(1, ceil(retry / 60))
                verb = "login" if action == "login" else "sign-up"
                raise HTTPException(
                    status_code=429,
                    detail=f"Too many {verb} attempts. Please try again in {minutes} minute{'s' if minutes != 1 else ''}.",
                    headers={"Retry-After": str(retry)},
                )


def record(action: str, email: str, ip: str, success: bool) -> None:
    now = utcnow()
    with connect() as conn:
        for key_type, key in _keys(email, ip).items():
            conn.execute(insert(auth_attempts).values(
                action=action, key_type=key_type, key=key, success=success, created_at=now,
            ))
        conn.execute(delete(auth_attempts).where(auth_attempts.c.created_at < now - timedelta(days=1)))


def clear_login_failures(email: str) -> None:
    with connect() as conn:
        conn.execute(delete(auth_attempts).where(and_(
            auth_attempts.c.action == "login",
            auth_attempts.c.key_type == "email",
            auth_attempts.c.key == _key(email),
        )))


def check_simple(action: str, subject: str, limit: int, window: timedelta, message: str) -> None:
    """Generic per-subject limit (e.g. feedback emails per user)."""
    since = utcnow() - window
    with connect() as conn:
        count = conn.execute(select(func.count()).where(and_(
            auth_attempts.c.action == action,
            auth_attempts.c.key_type == "subject",
            auth_attempts.c.key == _key(subject),
            auth_attempts.c.created_at >= since,
        ))).scalar_one()
    if count >= limit:
        raise HTTPException(status_code=429, detail=message, headers={"Retry-After": str(int(window.total_seconds()))})


def record_simple(action: str, subject: str) -> None:
    with connect() as conn:
        conn.execute(insert(auth_attempts).values(
            action=action, key_type="subject", key=_key(subject), success=True, created_at=utcnow(),
        ))
