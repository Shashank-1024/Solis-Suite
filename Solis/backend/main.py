import os
import sys
from pathlib import Path

# Load backend/.env BEFORE importing local modules: they read the environment at import time.
# Never on Vercel (VERCEL=1): configuration there comes only from the project's environment
# variables, even if a .env file were ever uploaded by mistake. Tests set SOLIS_SKIP_DOTENV=1 so
# a developer's real .env never leaks into them.
from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent
if os.environ.get("SOLIS_SKIP_DOTENV") != "1" and os.environ.get("VERCEL") != "1":
    load_dotenv(BACKEND_DIR / ".env")
if str(BACKEND_DIR) not in sys.path:  # flat local imports work whatever the working directory
    sys.path.insert(0, str(BACKEND_DIR))

import json  # noqa: E402
import logging  # noqa: E402
import re  # noqa: E402
import uuid  # noqa: E402
import zipfile  # noqa: E402
from collections import Counter  # noqa: E402
from datetime import timedelta  # noqa: E402
from functools import lru_cache  # noqa: E402
from typing import Optional  # noqa: E402

from fastapi import Depends, FastAPI, HTTPException, Request  # noqa: E402
from fastapi.exceptions import RequestValidationError  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import FileResponse, JSONResponse  # noqa: E402
from groq import APIConnectionError, APIStatusError, RateLimitError  # noqa: E402
from sqlalchemy import and_, delete, func, insert, select, update  # noqa: E402
from sqlalchemy.exc import IntegrityError  # noqa: E402
from starlette.exceptions import HTTPException as StarletteHTTPException  # noqa: E402

import config  # noqa: E402
import database  # noqa: E402
import email_service  # noqa: E402
import ratelimit  # noqa: E402
import usage  # noqa: E402
import verification_engine  # noqa: E402
from auth import (  # noqa: E402
    create_access_token,
    create_download_token,
    decode_download_token,
    generate_user_id,
    get_user,
    hash_password,
    verify_password,
    verify_token,
)
from database import connect, iso, usage_events, users, verifications  # noqa: E402
from models import (  # noqa: E402
    CorrectionPromptRequest,
    FeedbackRequest,
    LoginRequest,
    RegisterRequest,
    TestGroqKeyRequest,
    UpdateSettingsRequest,
    VerifyRequest,
)

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
log = logging.getLogger("solis")

# Refuse to start in production without strong secrets (raises config.ConfigError).
config.validate()

# Local SQLite: create/upgrade the schema automatically. Production (Postgres): run
# `python -m scripts.init_db` once instead (see that script); SOLIS_AUTO_INIT_DB=1 forces it here.
if database.is_sqlite() or os.environ.get("SOLIS_AUTO_INIT_DB") == "1":
    database.ensure_schema()

OPTIMA_ZIP = BACKEND_DIR / "assets" / "optima.zip"

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
}

app = FastAPI(
    title="Solis API",
    # No public schema/docs in production.
    docs_url=None if config.is_production() else "/api/docs",
    redoc_url=None,
    openapi_url=None if config.is_production() else "/api/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=config.allowed_origins(),
    allow_credentials=False,  # auth is a Bearer header, not cookies
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    for key, value in SECURITY_HEADERS.items():
        response.headers.setdefault(key, value)
    if request.url.path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


# ---------- error handling: never return stack traces, SQL or secrets ----------

@app.exception_handler(RequestValidationError)
async def validation_error(_request: Request, exc: RequestValidationError):
    # Pydantic's default 422 echoes the submitted input (which could be a password); send only
    # field names and messages.
    messages = []
    for err in exc.errors():
        field = ".".join(str(p) for p in err.get("loc", ()) if p not in ("body", "query"))
        msg = str(err.get("msg", "is invalid")).removeprefix("Value error, ")
        messages.append(f"{field}: {msg}" if field else msg)
    return JSONResponse(status_code=422, content={"detail": "; ".join(messages) or "Invalid request."})


@app.exception_handler(StarletteHTTPException)
async def http_error(_request: Request, exc: StarletteHTTPException):
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail},
                        headers=getattr(exc, "headers", None))


@app.exception_handler(Exception)
async def unhandled_error(request: Request, exc: Exception):
    # Log the type and route only; tracebacks can carry SQL parameters.
    log.error("Unhandled %s on %s %s", type(exc).__name__, request.method, request.url.path)
    return JSONResponse(status_code=500, content={"detail": "Something went wrong on our side. Please try again."})


# ---------- health ----------

@app.get("/api/health")
def health():
    return {"status": "ok", "database": "ok" if database.check_connection() else "unreachable"}


# ---------- auth ----------

@app.post("/api/auth/register")
def register(body: RegisterRequest, request: Request):
    email = body.email.strip().lower()
    ip = ratelimit.client_ip(request)
    ratelimit.check("register", email, ip)
    ratelimit.record("register", email, ip, success=False)  # every attempt counts

    with connect() as conn:
        existing = conn.execute(
            select(users.c.id).where((func.lower(users.c.email) == email) | (users.c.username == body.username.strip()))
        ).first()
    if existing:
        raise HTTPException(status_code=400, detail="Email or username already in use")

    user_id = generate_user_id()
    try:
        with connect() as conn:
            conn.execute(insert(users).values(
                id=user_id,
                name=body.name.strip(),
                username=body.username.strip(),
                email=email,
                password_hash=hash_password(body.password),
                experience_level=body.experience_level,
                groq_api_key=None,
                usage_count=0,
            ))
    except IntegrityError:
        raise HTTPException(status_code=400, detail="Email or username already in use") from None

    if body.groq_api_key and body.groq_api_key.strip():
        usage.store_groq_key(user_id, body.groq_api_key)

    return {"access_token": create_access_token(user_id), "token_type": "bearer"}


@app.post("/api/auth/login")
def login(body: LoginRequest, request: Request):
    email = body.email.strip().lower()
    ip = ratelimit.client_ip(request)
    ratelimit.check("login", email, ip)

    with connect() as conn:
        user = conn.execute(users.select().where(func.lower(users.c.email) == email)).mappings().first()
    if not user or not verify_password(body.password, user["password_hash"]):
        ratelimit.record("login", email, ip, success=False)
        raise HTTPException(status_code=401, detail="Invalid email or password")

    ratelimit.clear_login_failures(email)
    return {"access_token": create_access_token(user["id"]), "token_type": "bearer"}


# ---------- profile ----------

@app.get("/api/profile")
def get_profile(user: dict = Depends(verify_token)):
    if user.get("groq_api_key"):
        usage.user_groq_key(user)  # encrypts a legacy plaintext key in place
    return {
        "id": user["id"],
        "name": user["name"],
        "username": user["username"],
        "email": user["email"],
        "experience_level": user["experience_level"],
        "has_groq_key": bool(user["groq_api_key"]),
        "usage_count": user["usage_count"],
        "free_limit": usage.FREE_LIMIT,
    }


@app.patch("/api/profile")
def update_profile(body: UpdateSettingsRequest, user: dict = Depends(verify_token)):
    values = {}
    if body.name is not None:
        values["name"] = body.name.strip()
    if body.username is not None:
        values["username"] = body.username.strip()
    if body.experience_level is not None:
        values["experience_level"] = body.experience_level

    if values:
        try:
            with connect() as conn:
                if "username" in values:
                    taken = conn.execute(select(users.c.id).where(
                        and_(users.c.username == values["username"], users.c.id != user["id"])
                    )).first()
                    if taken:
                        raise HTTPException(status_code=400, detail="That username is already taken")
                conn.execute(update(users).where(users.c.id == user["id"]).values(**values))
        except IntegrityError:
            raise HTTPException(status_code=400, detail="That username is already taken") from None

    if body.groq_api_key is not None:
        usage.store_groq_key(user["id"], body.groq_api_key)  # "" removes the key

    if not values and body.groq_api_key is None:
        return {"success": True, "message": "Nothing to update"}
    return {"success": True}


@app.delete("/api/profile")
def delete_account(user: dict = Depends(verify_token)):
    # One transaction: the user's events, verifications and account go together or not at all.
    with connect() as conn:
        conn.execute(delete(usage_events).where(usage_events.c.user_id == user["id"]))
        conn.execute(delete(verifications).where(verifications.c.user_id == user["id"]))
        conn.execute(delete(users).where(users.c.id == user["id"]))
    return {"status": "deleted"}


# ---------- Groq calls ----------

FREE_CAPACITY_BUSY = ("Free capacity is busy right now. Try again in a minute, "
                      "or add your own Groq key for instant access.")
OWN_KEY_RATE_LIMITED = ("Your Groq key hit its rate limit. Wait a minute and try again, "
                        "or check your key's limits at console.groq.com.")


def _groq_http_error(exc: Exception, is_own_key: bool) -> HTTPException:
    status, _code, _msg = verification_engine._error_parts(exc)
    if verification_engine.is_model_unavailable(exc):
        _s, message = verification_engine.describe_groq_error(exc)
        return HTTPException(status_code=503, detail=message)
    if isinstance(exc, RateLimitError) or status == 429:
        if is_own_key:
            return HTTPException(status_code=429, detail={"error": "own_key_rate_limited", "message": OWN_KEY_RATE_LIMITED})
        return HTTPException(status_code=429, detail={"error": "free_capacity_busy", "message": FREE_CAPACITY_BUSY})
    if status == 401:
        if is_own_key:
            return HTTPException(status_code=400, detail={
                "error": "own_key_invalid",
                "message": "Groq rejected your API key. Update it in Settings.",
            })
        log.error("Groq rejected the platform key (SOLIS_GROQ_API_KEY)")
        return HTTPException(status_code=503, detail="Verification service temporarily unavailable. Please try again in a moment.")
    _s, message = verification_engine.describe_groq_error(exc)
    return HTTPException(status_code=503, detail=message)


def _resolve_key(user: dict) -> tuple[str, bool]:
    """(api_key, is_own_key) or an HTTPException: 402 when the free tier is used up."""
    try:
        api_key, is_own_key = usage.get_groq_key_for_user(user["id"])
    except Exception as exc:
        log.error("Usage lookup failed: %s", type(exc).__name__)
        raise HTTPException(status_code=500, detail="Could not check usage.") from None
    if api_key:
        return api_key, is_own_key
    profile = usage.get_user_profile(user["id"]) or {}
    count = profile.get("usage_count") or 0
    if count < usage.FREE_LIMIT:
        log.error("SOLIS_GROQ_API_KEY is not set; free verifications cannot run")
        raise HTTPException(status_code=503, detail="Free verifications are temporarily unavailable. "
                                                    "Add your own Groq key to continue.")
    raise HTTPException(status_code=402, detail={"error": "usage_limit_reached", "usage_count": count})


@app.post("/api/verify")
def verify(body: VerifyRequest, user: dict = Depends(verify_token)):
    if not body.requirement.strip():
        raise HTTPException(status_code=400, detail="Requirement must not be empty.")
    if not body.code.strip():
        raise HTTPException(status_code=400, detail="Code must not be empty.")
    if len(body.code) > 50_000:
        raise HTTPException(
            status_code=400,
            detail="Code is too long (over 50,000 characters). Please paste a smaller snippet.",
        )

    api_key, is_own_key = _resolve_key(user)

    # Nothing is charged before this call succeeds: any failure below returns early.
    try:
        result = verification_engine.analyze(body.requirement, body.code, api_key)
    except (APIConnectionError, RateLimitError, APIStatusError) as exc:
        raise _groq_http_error(exc, is_own_key) from None
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from None

    verification_id = str(uuid.uuid4())
    with connect() as conn:
        conn.execute(insert(verifications).values(
            id=verification_id, user_id=user["id"], requirement=body.requirement,
            code=body.code, result_json=json.dumps(result),
        ))
        if not is_own_key:
            conn.execute(update(users).where(users.c.id == user["id"])
                         .values(usage_count=users.c.usage_count + 1))
        conn.execute(insert(usage_events).values(user_id=user["id"], product="veritas"))

    result["id"] = verification_id
    return result


@app.post("/api/generate-correction-prompt")
def generate_correction_prompt(body: CorrectionPromptRequest, user: dict = Depends(verify_token)):
    if not body.requirement or not body.code or not body.issues:
        raise HTTPException(status_code=400, detail="requirement, code, and issues are all required.")

    breakdown = body.issues.get("requirement_breakdown", []) or []
    danger = body.issues.get("danger_flags", []) or []
    completeness = body.issues.get("completeness_issues", []) or []

    has_issues = (
        any(isinstance(i, dict) and i.get("status") in ("partial", "missing") for i in breakdown)
        or len(danger) > 0
        or len(completeness) > 0
    )
    if not has_issues:
        raise HTTPException(status_code=400, detail="No issues found to generate a correction for.")

    api_key, is_own_key = _resolve_key(user)

    # Correction prompts never consume a free verification.
    try:
        prompt_text = verification_engine.generate_correction_prompt(
            body.requirement, body.code, body.issues, api_key
        )
    except (APIConnectionError, RateLimitError, APIStatusError) as exc:
        raise _groq_http_error(exc, is_own_key) from None
    except (ValueError, AttributeError, TypeError) as exc:
        if isinstance(exc, ValueError):
            raise HTTPException(status_code=503, detail=str(exc)) from None
        raise HTTPException(status_code=400, detail="The issues list was not in the expected format.") from None

    with connect() as conn:
        if body.verification_id:
            conn.execute(update(verifications).where(and_(
                verifications.c.id == body.verification_id, verifications.c.user_id == user["id"],
            )).values(correction_prompt=prompt_text))
        conn.execute(insert(usage_events).values(user_id=user["id"], product="veritas"))

    return {"correction_prompt": prompt_text}


@app.post("/api/test-groq-key")
def test_groq_key(body: TestGroqKeyRequest, user: dict = Depends(verify_token)):
    from groq import Groq

    if not body.api_key.strip():
        raise HTTPException(status_code=400, detail="API key must not be empty.")

    # Test against the configured model (SOLIS_GROQ_MODEL), the one verification will use.
    model = verification_engine.get_model()
    try:
        client = Groq(api_key=body.api_key.strip(), timeout=30.0, max_retries=0)
        client.chat.completions.create(
            model=model,
            messages=[{"role": "user", "content": "Reply with the word ok."}],
            # Reasoning tokens count toward this budget, so leave room beyond the reply.
            max_completion_tokens=200,
            **verification_engine.reasoning_kwargs(model, "low"),
        )
    except (APIConnectionError, RateLimitError, APIStatusError) as exc:
        if isinstance(exc, APIStatusError) and exc.status_code == 401:
            return {"valid": False, "error": "That key did not work. Double-check it and try again."}
        if isinstance(exc, RateLimitError):
            # The key authenticated; it is just rate-limited right now.
            return {"valid": True, "error": None}
        _status, message = verification_engine.describe_groq_error(exc)
        return {"valid": False, "error": message}
    except Exception:
        return {"valid": False, "error": "Could not test the key. Please try again."}

    return {"valid": True, "error": None}


# ---------- verification history ----------

@app.get("/api/verifications")
def list_verifications(user: dict = Depends(verify_token)):
    with connect() as conn:
        rows = conn.execute(
            select(verifications.c.id, verifications.c.requirement, verifications.c.created_at)
            .where(verifications.c.user_id == user["id"])
            .order_by(verifications.c.created_at.desc())
            .limit(50)
        ).mappings().all()
    return {"verifications": [
        {"id": r["id"], "requirement": r["requirement"][:80], "created_at": iso(r["created_at"])}
        for r in rows
    ]}


@app.get("/api/verifications/{verification_id}")
def get_verification(verification_id: str, user: dict = Depends(verify_token)):
    with connect() as conn:
        row = conn.execute(verifications.select().where(and_(
            verifications.c.id == verification_id, verifications.c.user_id == user["id"],
        ))).mappings().first()
    if not row:
        raise HTTPException(status_code=404, detail="Verification not found")
    result = json.loads(row["result_json"])
    result["id"] = row["id"]
    result["requirement"] = row["requirement"]
    result["code"] = row["code"]
    result["correction_prompt"] = row["correction_prompt"]
    result["created_at"] = iso(row["created_at"])
    return result


@app.delete("/api/verifications/{verification_id}")
def delete_verification(verification_id: str, user: dict = Depends(verify_token)):
    with connect() as conn:
        conn.execute(delete(verifications).where(and_(
            verifications.c.id == verification_id, verifications.c.user_id == user["id"],
        )))
    return {"success": True}


# ---------- feedback ----------

FEEDBACK_PER_HOUR = 5


@app.post("/api/feedback")
def submit_feedback(body: FeedbackRequest, request: Request, user: dict = Depends(verify_token)):
    if not body.message.strip():
        raise HTTPException(status_code=400, detail="Message must not be empty.")
    if len(body.message) > 2000:
        raise HTTPException(status_code=400, detail="Message is too long (max 2000 characters).")
    ratelimit.check_simple("feedback", user["id"], FEEDBACK_PER_HOUR, timedelta(hours=1),
                           "You've sent a lot of feedback recently. Please try again later.")

    try:
        email_service.send_feedback_email(user["name"] or user["email"], user["email"], body.message)
    except Exception as exc:
        log.error("Feedback email failed: %s", type(exc).__name__)
        raise HTTPException(status_code=500, detail="Could not send feedback right now, please try again.") from None

    ratelimit.record_simple("feedback", user["id"])
    return {"status": "sent"}


# ---------- usage ----------

@app.get("/api/usage/calendar")
def get_usage_calendar(range: str = "year", user: dict = Depends(verify_token)):
    days_back = 31 if range == "month" else 366
    since = database.utcnow() - timedelta(days=days_back)
    with connect() as conn:
        rows = conn.execute(
            select(usage_events.c.created_at).where(and_(
                usage_events.c.user_id == user["id"],
                usage_events.c.created_at >= since,
                usage_events.c.product.in_(usage.DONUT_PRODUCTS),
            ))
        ).all()
    # Group by UTC day in Python: portable across SQLite and Postgres.
    counts = Counter(database.as_utc(r[0]).date().isoformat() for r in rows if r[0] is not None)
    return {"days": [{"date": d, "count": c} for d, c in sorted(counts.items())]}


@app.get("/api/usage/breakdown")
def get_usage_breakdown(user: dict = Depends(verify_token)):
    with connect() as conn:
        rows = conn.execute(
            select(usage_events.c.product, func.count())
            .where(and_(usage_events.c.user_id == user["id"], usage_events.c.product.in_(usage.DONUT_PRODUCTS)))
            .group_by(usage_events.c.product)
        ).all()
    breakdown = {p: 0 for p in usage.DONUT_PRODUCTS}
    for product, count in rows:
        breakdown[product] = count
    return breakdown


# ---------- Optima download (login-gated) ----------

@lru_cache(maxsize=4)
def _optima_version(_mtime: float) -> Optional[str]:
    try:
        with zipfile.ZipFile(OPTIMA_ZIP) as z:
            first = z.read("Optima/VERSION").decode("utf-8", "replace").splitlines()[0]
        m = re.search(r"\d+\.\d+\.\d+", first)
        return m.group(0) if m else None
    except Exception:
        return None


def optima_version() -> Optional[str]:
    if not OPTIMA_ZIP.is_file():
        return None
    return _optima_version(OPTIMA_ZIP.stat().st_mtime)


@app.get("/api/optima/info")
def optima_info():
    version = optima_version()
    return {"available": version is not None, "version": version}


@app.post("/api/optima/download-token")
def optima_download_token(user: dict = Depends(verify_token)):
    if not OPTIMA_ZIP.is_file():
        raise HTTPException(status_code=503, detail="The Optima download is not available right now.")
    token = create_download_token(user["id"])
    return {"token": token, "url": f"/api/optima/download?token={token}", "expires_in": 60}


@app.get("/api/optima/download")
def optima_download(token: Optional[str] = None):
    user_id = decode_download_token(token)
    if not get_user(user_id):
        raise HTTPException(status_code=401, detail="Download link is invalid. Log in and use the Download button.")
    if not OPTIMA_ZIP.is_file():
        raise HTTPException(status_code=503, detail="The Optima download is not available right now.")
    try:
        usage.log_usage_event(user_id, "optima_download")
    except Exception:
        log.warning("Could not record optima_download event")
    version = optima_version() or "latest"
    return FileResponse(
        OPTIMA_ZIP,
        media_type="application/zip",
        filename=f"optima-{version}.zip",
        headers={"Cache-Control": "no-store, private"},
    )


if __name__ == "__main__":
    import uvicorn
    print("Solis backend running at http://localhost:8500")
    uvicorn.run(app, host="127.0.0.1", port=8500)
