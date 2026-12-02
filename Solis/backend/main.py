import os
import json
import uuid
from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI, HTTPException, Depends
from fastapi.middleware.cors import CORSMiddleware
from groq import APIConnectionError, RateLimitError, APIStatusError

from database import get_db, init_db
from auth import verify_token, create_access_token, hash_password, verify_password, generate_user_id
import usage
import verification_engine
import email_service
from models import (
    RegisterRequest,
    LoginRequest,
    VerifyRequest,
    CorrectionPromptRequest,
    UpdateSettingsRequest,
    TestGroqKeyRequest,
    FeedbackRequest,
)

app = FastAPI(title="Solis API")
init_db()

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "https://solis.vercel.app",  # placeholder — replace with production Vercel URL
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.post("/api/auth/register")
def register(body: RegisterRequest):
    with get_db() as conn:
        existing = conn.execute(
            "SELECT id FROM users WHERE email = ? OR username = ?",
            (body.email, body.username),
        ).fetchone()
        if existing:
            raise HTTPException(status_code=400, detail="Email or username already in use")

        user_id = generate_user_id()
        password_hash = hash_password(body.password)

        conn.execute(
            """INSERT INTO users (id, name, username, email, password_hash, experience_level, groq_api_key, usage_count)
               VALUES (?, ?, ?, ?, ?, ?, ?, 0)""",
            (user_id, body.name, body.username, body.email, password_hash, body.experience_level, body.groq_api_key),
        )
        conn.commit()

    token = create_access_token(user_id)
    return {"access_token": token, "token_type": "bearer"}


@app.post("/api/auth/login")
def login(body: LoginRequest):
    with get_db() as conn:
        user = conn.execute("SELECT * FROM users WHERE email = ?", (body.email,)).fetchone()
        if not user or not verify_password(body.password, user["password_hash"]):
            raise HTTPException(status_code=401, detail="Invalid email or password")

    token = create_access_token(user["id"])
    return {"access_token": token, "token_type": "bearer"}


@app.get("/api/profile")
def get_profile(user: dict = Depends(verify_token)):
    return {
        "id": user["id"],
        "name": user["name"],
        "username": user["username"],
        "email": user["email"],
        "experience_level": user["experience_level"],
        "has_groq_key": bool(user["groq_api_key"]),
        "usage_count": user["usage_count"],
    }


@app.patch("/api/profile")
def update_profile(body: UpdateSettingsRequest, user: dict = Depends(verify_token)):
    updates = []
    values = []
    if body.name is not None:
        updates.append("name = ?")
        values.append(body.name)
    if body.username is not None:
        updates.append("username = ?")
        values.append(body.username)
    if body.experience_level is not None:
        updates.append("experience_level = ?")
        values.append(body.experience_level)
    if body.groq_api_key is not None:
        updates.append("groq_api_key = ?")
        values.append(body.groq_api_key)

    if not updates:
        return {"success": True, "message": "Nothing to update"}

    values.append(user["id"])
    with get_db() as conn:
        conn.execute(f"UPDATE users SET {', '.join(updates)} WHERE id = ?", values)
        conn.commit()

    return {"success": True}


@app.delete("/api/profile")
def delete_account(user: dict = Depends(verify_token)):
    with get_db() as conn:
        conn.execute("DELETE FROM users WHERE id = ?", (user["id"],))
        conn.commit()
    return {"status": "deleted"}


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

    try:
        api_key, is_own_key = usage.get_groq_key_for_user(user["id"])
    except Exception as exc:
        raise HTTPException(status_code=500, detail="Could not check usage.") from exc

    if not api_key:
        profile = usage.get_user_profile(user["id"])
        raise HTTPException(
            status_code=402,
            detail={
                "error": "usage_limit_reached",
                "usage_count": profile.get("usage_count", usage.FREE_LIMIT),
            },
        )

    try:
        result = verification_engine.analyze(body.requirement, body.code, api_key)
    except (APIConnectionError, RateLimitError, APIStatusError) as exc:
        status, message = verification_engine.describe_groq_error(exc)
        raise HTTPException(status_code=status, detail=message) from None
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    verification_id = str(uuid.uuid4())
    with get_db() as conn:
        conn.execute(
            """INSERT INTO verifications (id, user_id, requirement, code, result_json)
               VALUES (?, ?, ?, ?, ?)""",
            (verification_id, user["id"], body.requirement, body.code, json.dumps(result))
        )
        conn.commit()

    result["id"] = verification_id

    if not is_own_key:
        try:
            usage.increment_usage(user["id"])
        except Exception:
            pass

    try:
        usage.log_usage_event(user["id"], "veritas")
    except Exception:
        pass

    return result


@app.post("/api/generate-correction-prompt")
def generate_correction_prompt(body: CorrectionPromptRequest, user: dict = Depends(verify_token)):
    if not body.requirement or not body.code or not body.issues:
        raise HTTPException(status_code=400, detail="requirement, code, and issues are all required.")

    breakdown = body.issues.get("requirement_breakdown", [])
    danger = body.issues.get("danger_flags", [])
    completeness = body.issues.get("completeness_issues", [])

    has_issues = (
        any(i.get("status") in ("partial", "missing") for i in breakdown)
        or len(danger) > 0
        or len(completeness) > 0
    )
    if not has_issues:
        raise HTTPException(status_code=400, detail="No issues found to generate a correction for.")

    try:
        api_key, is_own_key = usage.get_groq_key_for_user(user["id"])
    except Exception as exc:
        raise HTTPException(status_code=500, detail="Could not check usage.") from exc

    if not api_key:
        profile = usage.get_user_profile(user["id"])
        raise HTTPException(
            status_code=402,
            detail={
                "error": "usage_limit_reached",
                "usage_count": profile.get("usage_count", usage.FREE_LIMIT),
            },
        )

    try:
        prompt_text = verification_engine.generate_correction_prompt(
            body.requirement, body.code, body.issues, api_key
        )
    except (APIConnectionError, RateLimitError, APIStatusError) as exc:
        status, message = verification_engine.describe_groq_error(exc)
        raise HTTPException(status_code=status, detail=message) from None
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    if body.verification_id:
        with get_db() as conn:
            conn.execute(
                "UPDATE verifications SET correction_prompt = ? WHERE id = ? AND user_id = ?",
                (prompt_text, body.verification_id, user["id"])
            )
            conn.commit()

    try:
        usage.log_usage_event(user["id"], "veritas")
    except Exception:
        pass

    return {"correction_prompt": prompt_text}


@app.get("/api/verifications")
async def list_verifications(user: dict = Depends(verify_token)):
    with get_db() as conn:
        rows = conn.execute(
            """SELECT id, requirement, created_at FROM verifications
               WHERE user_id = ? ORDER BY created_at DESC LIMIT 50""",
            (user["id"],)
        ).fetchall()
    return {"verifications": [
        {"id": r["id"], "requirement": r["requirement"][:80], "created_at": r["created_at"]}
        for r in rows
    ]}


@app.get("/api/verifications/{verification_id}")
async def get_verification(verification_id: str, user: dict = Depends(verify_token)):
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM verifications WHERE id = ? AND user_id = ?",
            (verification_id, user["id"])
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Verification not found")
    result = json.loads(row["result_json"])
    result["id"] = row["id"]
    result["requirement"] = row["requirement"]
    result["code"] = row["code"]
    result["correction_prompt"] = row["correction_prompt"]
    result["created_at"] = row["created_at"]
    return result


@app.delete("/api/verifications/{verification_id}")
async def delete_verification(verification_id: str, user: dict = Depends(verify_token)):
    with get_db() as conn:
        conn.execute(
            "DELETE FROM verifications WHERE id = ? AND user_id = ?",
            (verification_id, user["id"])
        )
        conn.commit()
    return {"success": True}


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


@app.post("/api/feedback")
def submit_feedback(body: FeedbackRequest, user: dict = Depends(verify_token)):
    if not body.message.strip():
        raise HTTPException(status_code=400, detail="Message must not be empty.")
    if len(body.message) > 2000:
        raise HTTPException(status_code=400, detail="Message is too long (max 2000 characters).")

    user_name = user["name"] or user["email"]

    try:
        email_service.send_feedback_email(user_name, user["email"], body.message)
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail="Could not send feedback right now, please try again.",
        ) from exc

    return {"status": "sent"}


@app.get("/api/usage/calendar")
async def get_usage_calendar(range: str = "year", user: dict = Depends(verify_token)):
    days_back = 31 if range == "month" else 366
    with get_db() as conn:
        rows = conn.execute(
            """SELECT DATE(created_at) as day, COUNT(*) as count
               FROM usage_events
               WHERE user_id = ? AND created_at >= DATE('now', ?)
               GROUP BY DATE(created_at)""",
            (user["id"], f"-{days_back} days")
        ).fetchall()
    return {"days": [{"date": row["day"], "count": row["count"]} for row in rows]}


@app.get("/api/usage/breakdown")
async def get_usage_breakdown(user: dict = Depends(verify_token)):
    with get_db() as conn:
        rows = conn.execute(
            """SELECT product, COUNT(*) as count
               FROM usage_events
               WHERE user_id = ?
               GROUP BY product""",
            (user["id"],)
        ).fetchall()
    breakdown = {"veritas": 0, "optima": 0}
    for row in rows:
        breakdown[row["product"]] = row["count"]
    return breakdown


if __name__ == "__main__":
    import uvicorn
    print("Solis backend running at http://localhost:8500")
    uvicorn.run(app, host="127.0.0.1", port=8500)
