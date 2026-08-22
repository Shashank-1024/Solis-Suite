from database import get_db
import os

FREE_LIMIT = 50


def get_user_profile(user_id: str) -> dict:
    with get_db() as conn:
        user = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return dict(user) if user else None


def increment_usage(user_id: str):
    profile = get_user_profile(user_id)
    new_count = profile.get("usage_count", 0) + 1
    with get_db() as conn:
        conn.execute("UPDATE users SET usage_count = ? WHERE id = ?", (new_count, user_id))
        conn.commit()


def log_usage_event(user_id: str, product: str = "veritas"):
    with get_db() as conn:
        conn.execute(
            "INSERT INTO usage_events (user_id, product) VALUES (?, ?)",
            (user_id, product)
        )
        conn.commit()


def get_groq_key_for_user(user_id: str) -> tuple[str, bool]:
    """Returns (api_key, is_users_own_key). Uses Solis's shared key under the free limit, user's own key above it."""
    profile = get_user_profile(user_id)
    usage_count = profile.get("usage_count", 0)
    user_key = profile.get("groq_api_key")

    if usage_count < FREE_LIMIT:
        return os.environ.get("SOLIS_GROQ_API_KEY"), False

    if user_key:
        return user_key, True

    return None, False
