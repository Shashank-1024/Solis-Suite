import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import Header, HTTPException
from jose import JWTError, jwt
from jose.exceptions import ExpiredSignatureError
from passlib.context import CryptContext

import config
from database import connect, users

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")

JWT_ALGORITHM = "HS256"
JWT_EXPIRE_DAYS = 30

DOWNLOAD_PURPOSE = "optima-download"
DOWNLOAD_TOKEN_SECONDS = 60


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return pwd_context.verify(plain_password, hashed_password)
    except Exception:
        return False


def _now() -> datetime:
    return datetime.now(timezone.utc)


def create_access_token(user_id: str) -> str:
    payload = {"sub": user_id, "typ": "access", "exp": _now() + timedelta(days=JWT_EXPIRE_DAYS)}
    return jwt.encode(payload, config.jwt_secret(), algorithm=JWT_ALGORITHM)


def decode_access_token(token: str) -> str:
    try:
        payload = jwt.decode(token, config.jwt_secret(), algorithms=[JWT_ALGORITHM])
    except JWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired session")
    # A short-lived purpose token (e.g. a download token) is never a session.
    if payload.get("purpose") or payload.get("typ", "access") != "access":
        raise HTTPException(status_code=401, detail="Invalid or expired session")
    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid token")
    return user_id


def create_download_token(user_id: str) -> str:
    now = _now()
    payload = {
        "sub": user_id,
        "purpose": DOWNLOAD_PURPOSE,
        "typ": "purpose",
        "iat": int(now.timestamp()),
        "exp": now + timedelta(seconds=DOWNLOAD_TOKEN_SECONDS),
    }
    return jwt.encode(payload, config.jwt_secret(), algorithm=JWT_ALGORITHM)


def decode_download_token(token: Optional[str]) -> str:
    """User id from a valid download token, else 401 with a clear message."""
    if not token:
        raise HTTPException(status_code=401, detail="Download link is missing its token. Log in and use the Download button.")
    try:
        payload = jwt.decode(token, config.jwt_secret(), algorithms=[JWT_ALGORITHM])
    except ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Download link expired. Go back to the Optima page and click Download again.")
    except JWTError:
        raise HTTPException(status_code=401, detail="Download link is invalid. Log in and use the Download button.")
    if payload.get("purpose") != DOWNLOAD_PURPOSE or not payload.get("sub"):
        raise HTTPException(status_code=401, detail="Download link is invalid. Log in and use the Download button.")
    return payload["sub"]


def get_user(user_id: str) -> dict | None:
    with connect() as conn:
        row = conn.execute(users.select().where(users.c.id == user_id)).mappings().first()
    return dict(row) if row else None


def verify_token(authorization: Optional[str] = Header(None)) -> dict:
    """Verifies a JWT from the Authorization header and returns the user record."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing or invalid authorization header")

    user_id = decode_access_token(authorization[len("Bearer "):].strip())
    user = get_user(user_id)
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    return user


def generate_user_id() -> str:
    return str(uuid.uuid4())
