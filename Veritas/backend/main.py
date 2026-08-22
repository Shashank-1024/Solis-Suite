import os
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from dotenv import load_dotenv
from groq import APIConnectionError, RateLimitError, APIStatusError
import verification_engine

load_dotenv()

app = FastAPI(title="Veritas API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class VerifyRequest(BaseModel):
    requirement: str
    code: str


class CorrectionRequest(BaseModel):
    requirement: str
    code: str
    issues: dict


@app.get("/api/health")
def health():
    return {"status": "ok", "groq_configured": bool(os.environ.get("GROQ_API_KEY"))}


@app.post("/api/verify")
def verify(body: VerifyRequest):
    if not os.environ.get("GROQ_API_KEY"):
        raise HTTPException(
            status_code=500,
            detail="Veritas is not configured. Add a GROQ_API_KEY to your .env file to enable verification.",
        )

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
        result = verification_engine.analyze(body.requirement, body.code)
    except (APIConnectionError, RateLimitError, APIStatusError) as exc:
        raise HTTPException(
            status_code=503,
            detail="Verification service temporarily unavailable. Please try again in a moment.",
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    return result


@app.post("/api/generate-correction-prompt")
def generate_correction_prompt(body: CorrectionRequest):
    if not os.environ.get("GROQ_API_KEY"):
        raise HTTPException(
            status_code=500,
            detail="Veritas is not configured. Add a GROQ_API_KEY to your .env file to enable verification.",
        )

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
        raise HTTPException(
            status_code=400,
            detail="No issues found to generate a correction for.",
        )

    try:
        prompt_text = verification_engine.generate_correction_prompt(
            body.requirement, body.code, body.issues
        )
    except (APIConnectionError, RateLimitError, APIStatusError) as exc:
        raise HTTPException(
            status_code=503,
            detail="Verification service temporarily unavailable. Please try again in a moment.",
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    return {"correction_prompt": prompt_text}


if __name__ == "__main__":
    import uvicorn
    print("Veritas backend running at http://localhost:8420")
    uvicorn.run(app, host="127.0.0.1", port=8420)
