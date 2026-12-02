# Solis

Solis is the shared web platform for [Optima](../Optima) and [Veritas] — accounts, usage
tracking, and a hosted Veritas verification experience, all in one place.

- **Optima** runs locally as an MCP server, giving Claude Code persistent memory of your project spec.
- **Veritas** checks AI-generated code against what you actually asked for, flagging safety and completeness issues.

Every account gets 50 free Veritas verifications using Solis's shared Groq key. After that,
bring your own free Groq API key (14,400 calls/day at no cost) to keep going.

## Backend setup

```
cd backend
copy .env.example .env
```

Fill in `.env` with:

- `JWT_SECRET` — a long random string used to sign session tokens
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

Accounts are stored in a self-hosted SQLite database (`backend/solis.db`), created automatically on
first run — no external database setup needed.

## Frontend setup

```
cd frontend
copy .env.example .env
```

Fill in `.env` with:

- `VITE_API_URL` — `http://localhost:8500` for local dev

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
