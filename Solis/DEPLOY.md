# Deploying Solis to Vercel

One Vercel project serves everything on one origin:

| Path | Served by |
|---|---|
| `/api/*` | `backend/` FastAPI app, as a Vercel Python Function (Python 3.12) |
| everything else | `frontend/` Vite build (`frontend/dist`), with SPA fallback to `index.html` |

The layout is defined in `vercel.json` with Vercel **Services** (`"services"` + top-level
`"rewrites"`), the model Vercel documents for a frontend and a backend in one project:
https://vercel.com/docs/services (config reference: https://vercel.com/docs/services/config-reference).
Services are in Beta on all plans. The older `experimentalServices` key is rejected for projects
created after 6 July 2026, so do not use it.

The database is Neon Postgres, added through Vercel's Marketplace. Locally, with no `DATABASE_URL`,
the backend keeps using `backend/solis.db` (SQLite) exactly as before.

---

## 1. Push to GitHub (through Solis-Suite)

Run these in PowerShell. `/MIR` makes the destination match the source, including deletions, so
`frontend/public/downloads/optima.zip` is removed from the repo. Real `.env` files, local
databases, virtual environments and build output are never copied.

```powershell
robocopy C:\Users\Shashank\Solis C:\Users\Shashank\Solis-Suite\Solis /MIR `
  /XD node_modules venv .venv __pycache__ dist .vercel .pytest_cache .claude .vscode `
  /XF .env .env.local .env.development .env.production *.db *.sqlite *.sqlite3 *.pyc

robocopy C:\Users\Shashank\Optima C:\Users\Shashank\Solis-Suite\Optima /MIR `
  /XD venv .venv node_modules __pycache__ .claude .vscode .pytest_cache logs `
  /XF .env .env.local *.log *.db *.pyc
```

Robocopy exit codes 0–7 mean success; 8 or higher means something failed.

Check what is about to be committed before you commit:

```powershell
cd C:\Users\Shashank\Solis-Suite
git status
# These must NOT appear: any .env (except .env.example), solis.db, venv/, node_modules/, dist/
git check-ignore -v Solis/backend/.env Solis/backend/solis.db    # both should print a matching rule
git ls-files --others --exclude-standard Solis | Select-String "assets/optima.zip|.env.example|.python-version|vercel.json"
# ^ these four SHOULD be listed: they must be committed
git add -A
git commit -m "Solis: Vercel deployment (Services, Neon, gated Optima download, security hardening)"
git push
```

Things to know about the repo:
- The repo root `.gitignore` ignores `.env.*`, which used to hide `backend/.env.example`.
  `Solis/.gitignore` now re-includes `.env.example` (`!**/.env.example`), so both templates get committed.
- `Solis/frontend/public/downloads/optima.zip` was committed before. The mirror deletes it, but it is
  still in **git history**. If the repo is public, older copies of the zip (and the whole `Optima/`
  source folder, which is in the same repo) can be downloaded from GitHub without logging in.
  The login gate protects only the Vercel site. See "Known gaps".
- `backend/assets/optima.zip` **must** be committed. The function serves it from there.

---

## 2. Create the Vercel project

1. https://vercel.com/new → **Import Git Repository** → `Shashank-1024/Solis-Suite`.
2. **Root Directory**: `Solis` (click *Edit* next to it and pick the `Solis` folder).
3. **Framework Preset**: Vercel should detect `vercel.json` with `services` and show
   **Services**. If it shows a framework instead, choose **Services** (or "Other"). The preset must
   not be Vite or FastAPI: those would treat the whole project as one app.
4. **Build and Output Settings**: leave every override **off** (no Build Command, Output Directory
   or Install Command in the dashboard). Each service's build is set in `vercel.json`:
   - `web`: root `frontend/`, `npm ci`, `npm run build`, output `dist`
   - `api`: root `backend/`, entrypoint `main:app`; Python version from `backend/.python-version`
     (3.12) and dependencies from `backend/requirements.txt`
5. Do **not** click Deploy yet. Add the database and environment variables first (steps 3–4).
   If you already deployed, that's fine: it will fail to start until the variables exist.
   Redeploy after step 4.

Node version: Project → Settings → General → Node.js Version: the default (20.x or later) works
with Vite 5.

---

## 3. Add Neon (Vercel Marketplace)

1. Project → **Storage** tab → **Create Database** → **Neon** (Serverless Postgres) → Continue.
2. Region: the one closest to your function region (Vercel's default function region is
   Washington, D.C., `iad1`; pick Neon's `aws-us-east-1`).
3. Plan: Free. Name it e.g. `solis`.
4. Connect it to the project for **Production** and **Preview**. Leave **Custom Prefix** empty.
5. **Create database branch for deployment → Preview**: turn this **on**. Otherwise preview
   deployments (every pushed branch or PR) write to your production database. Leave *Production*
   unchecked.

The integration adds these variables:

| Variable | What it is | Used by Solis |
|---|---|---|
| `DATABASE_URL` | **Pooled** connection string (PgBouncer, host contains `-pooler`) | **Yes**, read directly |
| `DATABASE_URL_UNPOOLED` | Direct connection | No (useful for manual admin work) |
| `PGHOST`, `PGUSER`, `PGPASSWORD`, `POSTGRES_*`, … | pieces / legacy names | No |

Solis reads `DATABASE_URL`, so the **pooled** string is used with no extra configuration. The app
uses no connection pool of its own (SQLAlchemy `NullPool`) and turns off psycopg's automatic
prepared statements, which is what a transaction-mode pooler needs.

To get the string for local use (steps 5–6): Neon Console → your project → **Connect** → keep
**Connection pooling ON** → copy. Treat it as a password: don't paste it into chats, issues or
commits.

---

## 4. Secrets and environment variables

Generate the two secrets **locally**, then paste each straight into the Vercel dashboard:

```powershell
cd C:\Users\Shashank\Solis\backend
venv\Scripts\python.exe -c "import secrets; print(secrets.token_urlsafe(48))"
venv\Scripts\python.exe -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

The first is `JWT_SECRET` (64 characters), the second is `SOLIS_ENCRYPTION_KEY`. Keep a copy of
`SOLIS_ENCRYPTION_KEY` in your password manager. If it is lost, stored user Groq keys can't be
decrypted, and users will have to enter them again.

Project → **Settings → Environment Variables** → add each one. Mark the secret ones **Sensitive**.

| Name | Required | Production | Preview | Notes |
|---|---|---|---|---|
| `DATABASE_URL` | yes | ✓ (Neon) | ✓ (Neon branch) | added by the Neon integration; don't add by hand |
| `JWT_SECRET` | **yes**: the app refuses to start without it | ✓ | ✓ (use a **different** value) | ≥ 32 chars; changing it logs everyone out |
| `SOLIS_ENCRYPTION_KEY` | **yes**: the app refuses to start without it | ✓ | ✓ (may differ) | Fernet key; don't rotate casually |
| `SOLIS_GROQ_API_KEY` | yes, for the free tier | ✓ | ✓ (or leave empty on preview to save quota) | the shared free-tier Groq key |
| `SOLIS_GROQ_MODEL` | no | optional | optional | default `openai/gpt-oss-120b` |
| `SOLIS_FEEDBACK_EMAIL` | no (feedback form errors without it) | ✓ | optional | Gmail address |
| `SOLIS_FEEDBACK_EMAIL_APP_PASSWORD` | no | ✓ | optional | Gmail App Password, Sensitive |
| `SOLIS_ALLOWED_ORIGINS` | no | leave empty | leave empty | the site is same-origin; default allows `https://<production domain>` only |
| `SOLIS_ENV` | no | `production` (optional) | `production` (optional) | Vercel sets `VERCEL=1`, which already turns on production mode |
| `SOLIS_AUTO_INIT_DB` | no | leave empty | `1` (recommended) | see step 5 |

Do **not** set `VITE_API_URL`. The frontend always calls relative `/api/...` URLs.

Production mode (`VERCEL=1` or `SOLIS_ENV=production`) refuses to start, and logs which variable is
wrong (never its value), if `JWT_SECRET` is missing, shorter than 32 characters or a known
placeholder, or if `SOLIS_ENCRYPTION_KEY` is missing or not a valid Fernet key. Preview deployments
also run in production mode, so they need these two variables too.

---

## 5. Initialise the database schema

**Production: run it once from your laptop, pointed at Neon.** It is idempotent: it creates
missing tables, indexes and columns and never drops or changes data. Run it again after any
release that adds a column.

```powershell
cd C:\Users\Shashank\Solis\backend
$env:DATABASE_URL = Read-Host "Neon pooled connection string"   # paste; not echoed to history
venv\Scripts\python.exe -m scripts.init_db
Remove-Item Env:DATABASE_URL
```

Expected output: `created table users`, `usage_events`, `verifications`, `auth_attempts` (first
run), then `Health check: ok`.

Why a command and not automatic on every start: on Vercel, each cold start would run schema
inspection queries against Neon before the first request, and several instances starting at once
can race on `CREATE TABLE` in Postgres. Running it once from your machine is fast, visible and
race-free. Locally, SQLite still initialises automatically at startup.

**Preview branches:** a Neon preview branch is a copy of the production branch, so it already has
the schema. For extra safety, set `SOLIS_AUTO_INIT_DB=1` for the **Preview** environment only,
which runs the same idempotent check at startup.

---

## 6. Run the test suite against Neon

The suite deletes all rows between tests, so it must run against an **empty** database, never
production. It refuses to run if the target already has users.

1. Neon Console → **Branches** → **Create branch** → name `tests`, parent `main`, **schema only**
   (if offered; otherwise create it and leave it empty). Copy its **pooled** connection string.
2. Run:

```powershell
cd C:\Users\Shashank\Solis\backend
venv\Scripts\python.exe -m pip install -r requirements-dev.txt
$env:SOLIS_TEST_DATABASE_URL = Read-Host "Neon TEST branch pooled connection string"
venv\Scripts\python.exe -m pytest -q tests
Remove-Item Env:SOLIS_TEST_DATABASE_URL
```

Expected: `46 passed`. Without `SOLIS_TEST_DATABASE_URL` the same suite runs against a temporary
SQLite file (`venv\Scripts\python.exe -m pytest -q tests`). Groq is mocked; no API calls are made.
Delete the `tests` branch afterwards if you like.

---

## 7. Deploy and smoke-test

Project → **Deployments** → **Redeploy** (or push a commit). In the build log, check for
`Using Python 3.12` and that both services (`web`, `api`) built.

Then, on `https://<your-project>.vercel.app`:

- [ ] **Health**: open `/api/health` → `{"status":"ok","database":"ok"}`. `"unreachable"` means
      `DATABASE_URL` is wrong or step 5 wasn't run.
- [ ] **Headers**: DevTools → Network → any response has `x-content-type-options: nosniff`,
      `x-frame-options: DENY`, `referrer-policy`, `permissions-policy`.
- [ ] **SPA routes**: reload on `/dashboard`, `/optima`, `/settings` → the page loads (not 404).
- [ ] **Register** a test account (password ≥ 8 characters).
- [ ] **Log out / log in**. Then 6 wrong passwords in a row → "Too many login attempts…".
- [ ] **Verify** a small snippet → result shows, and the dashboard usage goes from 0 to 1 of 50.
- [ ] **Correction prompt** on a result with issues → the prompt appears, and usage is unchanged.
- [ ] **BYOK**: Settings → add your own Groq key → *Test & Save* works. Verify again → usage stays
      the same (your own key is used and doesn't count).
- [ ] **Optima download, logged out**: `/optima` shows "Log in to download". Open
      `/api/optima/download` directly → 401 JSON. `/downloads/optima.zip` → the app page, not a zip.
- [ ] **Optima download, logged in**: the button downloads `optima-0.12.2.zip`. Copy the
      `/api/optima/download?token=…` URL from DevTools, wait over 60 s, open it → 401 "expired".
- [ ] **Dashboard**: the activity calendar and donut render. Downloads don't count in the donut.
- [ ] **Settings**: change name/username → saved.
- [ ] **Feedback**: send a message → it arrives in the feedback inbox. If it errors, check the two
      `SOLIS_FEEDBACK_EMAIL*` variables. Vercel allows outbound SMTP on 587, but this was not
      tested from a deployed function.
- [ ] **Account deletion**: Settings → delete → you're logged out, and logging in again fails.
- [ ] Function logs (Project → Logs): no `ConfigError`, and no tracebacks with secrets.

---

## 8. Known gaps, and rolling back

### Known gaps (not built yet)
- **Session token in `localStorage`**: an XSS bug could steal it. Move to an `httpOnly`,
  `Secure`, `SameSite=Lax` cookie with CSRF protection.
- **No email verification**: anyone can register any address.
- **No password reset**: a user who forgets their password is locked out (you'd have to reset it
  by hand in the DB).
- **Sessions can't be revoked**: JWTs last 30 days. Logging out only deletes the token in the
  browser. Rotating `JWT_SECRET` logs out everyone.
- **Optima is public on GitHub** if the Solis-Suite repo is public (the `Optima/` source folder,
  plus the old zip in git history). Make the repo private if the download gate matters.
- **Shared Groq free-tier capacity**: every free user shares one key's rate limits. Under load,
  users see "Free capacity is busy…" and are offered bring-your-own-key.
- **Rate limits** are per email/IP in the database: 5 failed logins per email and 20 per IP per
  15 min; 5 sign-ups per email and per IP per 15 min. There's no CAPTCHA, so a distributed attack
  can still create accounts.
- **No content-security-policy** beyond `frame-ancestors 'none'`. The page loads Google Fonts; a
  full CSP needs testing.
- **Python dependencies are lower-bounded, not locked** (`requirements.txt`). Consider pinning
  exact versions once the deployment is stable.
- **`excludeFiles` in `vercel.json`**: a local `vercel build` (CLI 59) bundled everything under
  `backend/`, including `tests/` and `scripts/`. That is harmless because only committed files
  deploy, and `.env`/`*.db` are never committed. The app also ignores `.env` on Vercel.

### Rolling back a bad deploy
- Project → **Deployments** → pick the last good deployment → **⋯** → **Instant Rollback**
  (on Hobby, to the immediately previous production deployment) or **Promote to Production**.
  It takes effect in seconds, with no rebuild.
- Environment variable changes only apply to new deployments. After fixing a variable, **Redeploy**.
- Database: rollbacks do not touch Neon. The schema script only adds tables and columns, so an older
  deployment keeps working with a newer schema. To restore data, use Neon Console → **Restore**
  (point-in-time restore of the branch, within your plan's history window).
- To roll back a code change in git: `git revert <commit>` in Solis-Suite and push.
