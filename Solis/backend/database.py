"""Database access: one SQLAlchemy (2.x Core) code path for SQLite and Postgres.

- DATABASE_URL unset  -> local SQLite at backend/solis.db (laptop setup).
- DATABASE_URL set    -> that database. postgres:// and postgresql:// URLs are rewritten to
  postgresql+psycopg:// (psycopg 3). On Vercel, use Neon's POOLED connection string
  (host contains "-pooler"); see DEPLOY.md.

Serverless-safe: NullPool, so no connection outlives a request. Each `connect()` opens a
connection and closes it at the end of the `with` block. Neon's pooler (PgBouncer) does the
pooling. psycopg's automatic prepared statements are turned off because a transaction-mode
pooler may hand the next statement to a different server connection.

Schema: `ensure_schema()` creates missing tables, indexes and columns. It is idempotent and only
adds; it never drops or alters existing data. It runs automatically at startup for local SQLite,
and in production is run once with `python -m scripts.init_db` (see that script for why).
"""
from __future__ import annotations

import logging
import os
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    String,
    Table,
    Text,
    create_engine,
    event,
    inspect,
    text,
)
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.pool import NullPool
from sqlalchemy.schema import CreateIndex

log = logging.getLogger("solis.database")

SQLITE_PATH = Path(__file__).parent / "solis.db"


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


metadata = MetaData()

users = Table(
    "users",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("name", Text, nullable=False),
    Column("username", Text, nullable=False, unique=True),
    Column("email", Text, nullable=False, unique=True),
    Column("password_hash", Text, nullable=False),
    Column("experience_level", Text, server_default="beginner"),
    # Fernet ciphertext ("enc:v1:..."), never the plain key. Legacy plaintext rows are
    # encrypted the next time they are read or saved (see crypto.py / usage.py).
    Column("groq_api_key", Text, nullable=True),
    Column("usage_count", Integer, nullable=False, server_default="0"),
    Column("created_at", DateTime(timezone=True), default=utcnow),
)

usage_events = Table(
    "usage_events",
    metadata,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("user_id", String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
    Column("product", Text, nullable=False),
    Column("created_at", DateTime(timezone=True), default=utcnow),
    Index("ix_usage_events_user_created", "user_id", "created_at"),
)

verifications = Table(
    "verifications",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("user_id", String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
    Column("requirement", Text, nullable=False),
    Column("code", Text, nullable=False),
    Column("result_json", Text, nullable=False),
    Column("correction_prompt", Text, nullable=True),
    Column("created_at", DateTime(timezone=True), default=utcnow),
    Index("ix_verifications_user_created", "user_id", "created_at"),
)

# Login/register attempts for rate limiting. Stored in the DB because serverless functions do
# not share memory. `key` is an HMAC of the email or IP, never the raw value.
auth_attempts = Table(
    "auth_attempts",
    metadata,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("action", Text, nullable=False),     # "login" | "register"
    Column("key_type", Text, nullable=False),   # "email" | "ip"
    Column("key", Text, nullable=False),
    Column("success", Boolean, nullable=False, default=False),
    Column("created_at", DateTime(timezone=True), nullable=False, default=utcnow),
    Index("ix_auth_attempts_lookup", "action", "key_type", "key", "created_at"),
)


def database_url() -> str:
    raw = os.environ.get("DATABASE_URL", "").strip()
    if not raw:
        return f"sqlite:///{SQLITE_PATH.as_posix()}"
    return normalize_url(raw)


def normalize_url(url: str) -> str:
    """postgres:// / postgresql:// / postgresql+psycopg2:// -> postgresql+psycopg:// (psycopg 3)."""
    for prefix in ("postgres://", "postgresql://", "postgresql+psycopg2://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix):]
    return url


def is_sqlite(url: str | None = None) -> bool:
    return (url or database_url()).startswith("sqlite")


_engine: Engine | None = None
_engine_url: str | None = None


def get_engine() -> Engine:
    """The engine for the current DATABASE_URL (re-created if the URL changes, e.g. in tests)."""
    global _engine, _engine_url
    url = database_url()
    if _engine is None or url != _engine_url:
        if _engine is not None:
            _engine.dispose()
        if is_sqlite(url):
            engine = create_engine(url, poolclass=NullPool, connect_args={"check_same_thread": False})

            @event.listens_for(engine, "connect")
            def _sqlite_pragmas(dbapi_conn, _record):
                cur = dbapi_conn.cursor()
                cur.execute("PRAGMA foreign_keys=ON")
                cur.close()
        else:
            engine = create_engine(
                url,
                poolclass=NullPool,
                pool_pre_ping=True,
                connect_args={"prepare_threshold": None, "connect_timeout": 10},
            )
        _engine, _engine_url = engine, url
    return _engine


@contextmanager
def connect():
    """A connection inside one transaction: committed on success, rolled back on error."""
    with get_engine().begin() as conn:
        yield conn


def ensure_schema(conn: Connection | None = None) -> list[str]:
    """Create missing tables, indexes and columns. Idempotent. Returns what was changed."""
    if conn is None:
        with connect() as c:
            return ensure_schema(c)

    changes: list[str] = []
    insp = inspect(conn)
    existing = set(insp.get_table_names())

    for table in metadata.sorted_tables:
        if table.name not in existing:
            table.create(conn, checkfirst=True)  # also creates its indexes
            changes.append(f"created table {table.name}")
            continue
        have_cols = {c["name"] for c in insp.get_columns(table.name)}
        for col in table.columns:
            if col.name in have_cols:
                continue
            col_type = col.type.compile(dialect=conn.dialect)
            default = ""
            if col.server_default is not None:
                default = f" DEFAULT {_literal_default(col)}"
            # Added columns are nullable (or have a default), so this is safe on existing rows.
            conn.execute(text(f'ALTER TABLE "{table.name}" ADD COLUMN "{col.name}" {col_type}{default}'))
            changes.append(f"added column {table.name}.{col.name}")
        have_idx = {i["name"] for i in insp.get_indexes(table.name)}
        for idx in table.indexes:
            if idx.name not in have_idx:
                conn.execute(CreateIndex(idx))
                changes.append(f"created index {idx.name}")
    return changes


def _literal_default(col) -> str:
    """Server defaults here are plain strings ("beginner", "0"); render them as SQL literals."""
    value = str(col.server_default.arg)
    if isinstance(col.type, Integer):
        return str(int(value))
    return "'" + value.replace("'", "''") + "'"


def check_connection() -> bool:
    """True if the database answers and the schema exists. Never raises, never returns details."""
    try:
        with connect() as conn:
            conn.execute(users.select().with_only_columns(users.c.id).limit(1)).first()
        return True
    except Exception:
        log.warning("Database health check failed", exc_info=False)
        return False


def as_utc(value) -> datetime | None:
    """DB timestamp -> aware UTC datetime. SQLite returns naive values (stored in UTC)."""
    if value is None:
        return None
    if isinstance(value, str):  # rows written by the pre-SQLAlchemy code (CURRENT_TIMESTAMP)
        value = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def iso(value) -> str | None:
    dt = as_utc(value)
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ") if dt else None
