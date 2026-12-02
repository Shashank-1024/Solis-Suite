"""Free-tier accounting and which Groq key a request uses.

Key choice (in this order):
1. The user's own Groq key, if they saved one: used immediately, never counts against the free tier.
2. Solis's shared key (SOLIS_GROQ_API_KEY) while usage_count < FREE_LIMIT.
3. Nothing: the client gets 402 and shows the bring-your-own-key prompt.

usage_count goes up only after a verification succeeds (see main.verify), with an atomic
UPDATE, so failures (429, 5xx, bad output) never consume a free use.
"""
import os

from sqlalchemy import insert, update

import crypto
from database import connect, usage_events, users

FREE_LIMIT = 50

# Products counted in the dashboard donut. Other events (e.g. "optima_download") are recorded
# for activity history but are not product usage.
DONUT_PRODUCTS = ("veritas", "optima")


def get_user_profile(user_id: str) -> dict | None:
    with connect() as conn:
        row = conn.execute(users.select().where(users.c.id == user_id)).mappings().first()
    return dict(row) if row else None


def increment_usage(user_id: str) -> None:
    with connect() as conn:
        conn.execute(update(users).where(users.c.id == user_id).values(usage_count=users.c.usage_count + 1))


def log_usage_event(user_id: str, product: str = "veritas") -> None:
    with connect() as conn:
        conn.execute(insert(usage_events).values(user_id=user_id, product=product))


def store_groq_key(user_id: str, plain_key: str | None) -> None:
    value = crypto.encrypt(plain_key.strip()) if plain_key and plain_key.strip() else None
    with connect() as conn:
        conn.execute(update(users).where(users.c.id == user_id).values(groq_api_key=value))


def user_groq_key(profile: dict) -> str | None:
    """The user's own key, decrypted. A legacy plaintext value is re-saved encrypted."""
    stored = profile.get("groq_api_key")
    if not stored:
        return None
    if not crypto.is_encrypted(stored):
        store_groq_key(profile["id"], stored)
    return crypto.decrypt(stored)


def platform_key() -> str | None:
    return os.environ.get("SOLIS_GROQ_API_KEY", "").strip() or None


def get_groq_key_for_user(user_id: str) -> tuple[str | None, bool]:
    """(api_key, is_users_own_key). (None, False) means: free tier used up and no own key."""
    profile = get_user_profile(user_id) or {}
    own = user_groq_key(profile) if profile else None
    if own:
        return own, True
    if (profile.get("usage_count") or 0) < FREE_LIMIT:
        return platform_key(), False
    return None, False
