# Solis

Solis is the shared web platform for [Optima](../Optima) and [Veritas] — accounts, usage
tracking, and a hosted Veritas verification experience, all in one place.

- **Optima** runs locally as an MCP server, giving Claude Code persistent memory of your project spec.
- **Veritas** checks AI-generated code against what you actually asked for, flagging safety and completeness issues.

Every account gets 50 free Veritas verifications using Solis's shared Groq key. After that,
bring your own free Groq API key to keep going (Groq's free tier has daily limits that vary by
model; see https://console.groq.com/settings/limits). A user who saves their own key uses it
straight away, and it never counts against the 50 free verifications.

## Backend setup

```
cd backend
copy .env.example .env
```

Fill in `.env` with:

- `JWT_SECRET` — a long random string (32+ characters) used to sign session and download tokens
- `SOLIS_ENCRYPTION_KEY` — Fernet key that encrypts users' Groq keys (optional locally; see `.env.example`)
- `DATABASE_URL` — leave unset locally (SQLite)
- `SOLIS_GROQ_API_KEY` — a Groq API key used for everyone's free-tier verifications
- `SOLIS_FEEDBACK_EMAIL` / `SOLIS_FEEDBACK_EMAIL_APP_PASSWORD` — used to send feedback emails
- `SOLIS_GROQ_MODEL` (optional) — the Groq model used for verification, correction prompts and
  key tests, for the shared key and for users' own keys alike. Default: `openai/gpt-oss-120b`.
  If Groq retires a model, change this; no code change is needed
  (current models: https://console.groq.com/docs/models).

### Groq model

The model ID lives in one place: `backend/verification_engine.py` (`get_model()`). The default moved
from `llama-3.3-70b-versatile` (shut down by Groq for free/developer accounts on 2026-08-16) to
`openai/gpt-oss-120b`, a reasoning model:

- Calls send `include_reasoning=False`, so only the final answer comes back; reasoning text never
  reaches the JSON parser or the correction prompt.
- Verification uses strict Structured Outputs (`json_schema`, `strict: true`); if a configured model
  doesn't support that, it falls back to JSON mode. The result is still validated, and a malformed
  result returns a clear error, never a made-up score.
- Reasoning effort: `medium` for verification, `low` for correction prompts and key tests.
  Reasoning tokens count against `max_completion_tokens`, so the limits leave room for them.
- A retired/unknown model returns "Groq model '<id>' is unavailable. Set SOLIS_GROQ_MODEL…";
  rate limits return a 429 with a friendly message.

### Database

One SQLAlchemy code path for both databases (`backend/database.py`):

- `DATABASE_URL` unset → local SQLite (`backend/solis.db`), created/upgraded automatically at startup.
- `DATABASE_URL` set → Postgres via psycopg 3 (`postgres://` URLs are accepted). Production uses
  Neon's pooled connection string. Create/upgrade the schema with `python -m scripts.init_db`.

Optional: `python -m scripts.migrate_sqlite_to_postgres` copies local users, usage and verifications
to Postgres. Production starts with a fresh database, so you don't need it.

### Security notes

- In production (`SOLIS_ENV=production` or on Vercel), startup fails without a strong `JWT_SECRET`
  and a `SOLIS_ENCRYPTION_KEY`. Locally, dev defaults are used with a warning.
- Users' Groq keys are encrypted at rest (Fernet) and never returned by the API.
- Login and sign-up are rate-limited in the database. Deleting an account also deletes its usage
  history and verifications.

### Optima download

`backend/assets/optima.zip` (built by `python scripts/build_dist.py` in the Optima folder) is served
only through `POST /api/optima/download-token` (requires a login) →
`GET /api/optima/download?token=…` (a token valid for 60 seconds). It is never a static file.

### Tests

```
cd backend
venv\Scripts\python.exe -m pip install -r requirements-dev.txt
venv\Scripts\python.exe -m pytest -q tests
```

The tests use a temporary SQLite database and a mocked Groq, and never read `.env`. Set
`SOLIS_TEST_DATABASE_URL` to an empty Postgres database to run the same tests on Postgres.

## Frontend setup

```
cd frontend
copy .env.example .env
```

No variables are needed. The frontend always calls relative `/api` URLs: Vite proxies them to port
8500 in dev, and on Vercel they are same-origin. Leave `VITE_API_URL` empty or remove it.

## Running locally

**Backend** (port 8500):

```
cd backend
venv\Scripts\python.exe main.py
```

**Frontend** (separate terminal):

```
cd frontend
npm run dev
```

Then open the Vite dev server URL (typically http://localhost:5173).

## Deploying

See [DEPLOY.md](DEPLOY.md) (Vercel + Neon, one project, same origin).
