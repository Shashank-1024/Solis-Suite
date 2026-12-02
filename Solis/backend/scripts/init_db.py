"""Create or upgrade the Solis schema (idempotent).

    cd backend
    python -m scripts.init_db            # uses DATABASE_URL, or local SQLite if unset

Creates missing tables, indexes and columns; never drops or changes existing data, so it is safe
to run any number of times (e.g. after every deploy that adds a column).

Why a command for production instead of running it on every startup:
- On Vercel every cold start would run schema inspection queries against Neon, adding latency to
  the first request of each new function instance.
- Several instances can cold-start at once; concurrent CREATE TABLE IF NOT EXISTS on Postgres can
  fail with a duplicate-type error.
- DDL runs once, from your machine, where you see the result.
Locally (SQLite) the app still runs this automatically at startup, so nothing changes on a laptop.
SOLIS_AUTO_INIT_DB=1 forces the automatic run anywhere.
"""
import os
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from dotenv import load_dotenv  # noqa: E402

if os.environ.get("SOLIS_SKIP_DOTENV") != "1":
    load_dotenv(BACKEND_DIR / ".env")  # never overrides a DATABASE_URL already in the environment

import database  # noqa: E402


def main() -> int:
    url = database.database_url()
    target = "SQLite (backend/solis.db)" if database.is_sqlite(url) else "Postgres (DATABASE_URL)"
    print(f"Initialising schema on {target} ...")
    changes = database.ensure_schema()
    if changes:
        for c in changes:
            print(f"  - {c}")
    else:
        print("  Schema already up to date.")
    print("Health check:", "ok" if database.check_connection() else "FAILED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
