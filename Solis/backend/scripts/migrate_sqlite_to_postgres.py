"""OPTIONAL: copy users, usage_events and verifications from a local SQLite file to Postgres.

Production starts with a fresh database, so you do not need this. It exists in case you ever want
to carry local accounts over. It is idempotent: rows whose id already exists in the target are
skipped; usage_events are compared by count per (user_id, product, created_at second).

    cd backend
    set DATABASE_URL=<target Postgres URL>          (PowerShell: $env:DATABASE_URL = "...")
    python -m scripts.migrate_sqlite_to_postgres --sqlite solis.db --dry-run
    python -m scripts.migrate_sqlite_to_postgres --sqlite solis.db

Groq keys: plaintext keys found in SQLite are encrypted with SOLIS_ENCRYPTION_KEY on the way in, so
set the SAME SOLIS_ENCRYPTION_KEY as production when you run it. Already-encrypted values are
copied as they are (they only decrypt if the key matches).
The target schema is created first if it is missing.
"""
import argparse
import os
import sys
from collections import Counter
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import create_engine, select  # noqa: E402
from sqlalchemy.pool import NullPool  # noqa: E402

import crypto  # noqa: E402
import database  # noqa: E402
from database import usage_events, users, verifications  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--sqlite", type=Path, default=BACKEND_DIR / "solis.db", help="source SQLite file")
    ap.add_argument("--dry-run", action="store_true", help="count what would be copied, write nothing")
    args = ap.parse_args()

    target_url = database.database_url()
    if database.is_sqlite(target_url):
        print("DATABASE_URL must point at the target Postgres database.")
        return 2
    if not os.environ.get("SOLIS_ENCRYPTION_KEY", "").strip():
        print("Set SOLIS_ENCRYPTION_KEY to the production value first (plaintext Groq keys are encrypted with it).")
        return 2
    if not args.sqlite.is_file():
        print(f"SQLite file not found: {args.sqlite}")
        return 2

    source = create_engine(f"sqlite:///{args.sqlite.resolve().as_posix()}", poolclass=NullPool)
    with source.connect() as src:
        src_users = [dict(r) for r in src.execute(select(users)).mappings()]
        src_events = [dict(r) for r in src.execute(select(usage_events)).mappings()]
        src_verifs = [dict(r) for r in src.execute(select(verifications)).mappings()]
    print(f"Source: {len(src_users)} users, {len(src_events)} usage events, {len(src_verifs)} verifications")

    if not args.dry_run:
        database.ensure_schema()

    with database.connect() as dst:
        have_users = {r[0] for r in dst.execute(select(users.c.id))}
        have_verifs = {r[0] for r in dst.execute(select(verifications.c.id))}
        # Events have no stable id across databases: compare counts per (user, product, second),
        # so re-running copies only what is missing and never collapses same-second events.
        have_events = Counter((r[0], r[1], database.iso(r[2])) for r in
                              dst.execute(select(usage_events.c.user_id, usage_events.c.product, usage_events.c.created_at)))

        new_users = []
        for u in src_users:
            if u["id"] in have_users:
                continue
            key = u.get("groq_api_key")
            if key and not crypto.is_encrypted(key):
                u["groq_api_key"] = crypto.encrypt(key)
            u["email"] = (u["email"] or "").strip().lower()
            u["created_at"] = database.as_utc(u.get("created_at"))
            new_users.append(u)
        valid_ids = have_users | {u["id"] for u in new_users}
        new_verifs = [dict(v, created_at=database.as_utc(v.get("created_at"))) for v in src_verifs
                      if v["id"] not in have_verifs and v["user_id"] in valid_ids]
        new_events = []
        for e in src_events:
            sig = (e["user_id"], e["product"], database.iso(e.get("created_at")))
            if e["user_id"] not in valid_ids:
                continue
            if have_events[sig] > 0:
                have_events[sig] -= 1
                continue
            new_events.append({"user_id": e["user_id"], "product": e["product"],
                               "created_at": database.as_utc(e.get("created_at"))})

        print(f"To copy: {len(new_users)} users, {len(new_events)} usage events, {len(new_verifs)} verifications")
        if args.dry_run:
            print("Dry run: nothing written.")
            return 0
        if new_users:
            dst.execute(users.insert(), new_users)
        if new_verifs:
            dst.execute(verifications.insert(), new_verifs)
        if new_events:
            dst.execute(usage_events.insert(), new_events)
    print("Done.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
