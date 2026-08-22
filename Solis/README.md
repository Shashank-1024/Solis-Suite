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
