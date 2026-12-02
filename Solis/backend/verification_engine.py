"""
Solis verification engine.

Sends a user's original requirement and the AI-generated code they received to
the Groq API and returns a structured JSON analysis covering requirement match,
safety/danger flags, and completeness issues.

The model is configured in ONE place: SOLIS_GROQ_MODEL (env), default
openai/gpt-oss-120b. It applies to the shared key and to users' own keys.
gpt-oss-120b is a reasoning model: we request include_reasoning=False so only the
final answer comes back in message.content, and budget max_completion_tokens for
reasoning + answer (reasoning tokens count against it).

Same prompt structure as Veritas v0.1/v0.2 — the Groq API key is passed in as
a parameter here instead of read from the environment, since it varies per user
(shared free-tier key vs. a user's own bring-your-own-key).
"""

import json
import os

from groq import Groq, APIConnectionError, RateLimitError, APIStatusError

DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b"
MODEL_ENV_VAR = "SOLIS_GROQ_MODEL"
MODELS_DOCS_URL = "console.groq.com/docs/models"

# Verification uses "medium" reasoning (see Solis README, "Groq model"); correction
# prompts and key tests use "low".
VERIFY_REASONING_EFFORT = "medium"
VERIFY_MAX_COMPLETION_TOKENS = 8000
REQUEST_TIMEOUT_SECONDS = 120.0


def get_model() -> str:
    return os.environ.get(MODEL_ENV_VAR, "").strip() or DEFAULT_GROQ_MODEL


def _client(api_key: str) -> Groq:
    return Groq(api_key=api_key, timeout=REQUEST_TIMEOUT_SECONDS, max_retries=1)


def reasoning_kwargs(model: str, effort: str) -> dict:
    """Reasoning controls for models that accept them (Groq rejects them on other models)."""
    if model.startswith("openai/gpt-oss"):
        return {"reasoning_effort": effort, "include_reasoning": False}
    if model.startswith("qwen/qwen3"):
        return {"reasoning_format": "hidden"}
    return {}


def _error_parts(exc: Exception) -> tuple[int | None, str, str]:
    status = getattr(exc, "status_code", None)
    body = getattr(exc, "body", None)
    err = body.get("error", body) if isinstance(body, dict) else {}
    if not isinstance(err, dict):
        err = {}
    return status, (err.get("code") or ""), (err.get("message") or "")


def is_model_unavailable(exc: Exception) -> bool:
    status, code, message = _error_parts(exc)
    if code in ("model_not_found", "model_decommissioned"):
        return True
    m = message.lower()
    return status in (400, 404) and "model" in m and ("not exist" in m or "decommission" in m)


def describe_groq_error(exc: Exception) -> tuple[int, str]:
    """(HTTP status for our API, friendly message). Never includes keys or request data."""
    status, _code, _message = _error_parts(exc)
    if is_model_unavailable(exc):
        return 503, (f"Groq model '{get_model()}' is unavailable. Set {MODEL_ENV_VAR} to a current "
                     f"model, see {MODELS_DOCS_URL}")
    if isinstance(exc, RateLimitError) or status == 429:
        return 429, "Groq rate limit reached. Please wait a minute and try again."
    if status == 401:
        return 503, "Groq rejected the API key. Check that the key is correct and active."
    if isinstance(exc, APIConnectionError):
        return 503, "Could not reach the verification service (network error or timeout). Please try again."
    return 503, "Verification service temporarily unavailable. Please try again in a moment."


def _str(desc: str) -> dict:
    return {"type": "string", "description": desc}


def _obj(props: dict) -> dict:
    # Strict mode: every property required, no extra properties.
    return {"type": "object", "properties": props, "required": list(props), "additionalProperties": False}


VERIFICATION_SCHEMA = _obj({
    "summary": _str("2-3 sentence plain English verdict"),
    "overall_score": {"type": "integer", "description": "0-100"},
    "detected_language": _str("programming language/framework"),
    "requirement_breakdown": {"type": "array", "items": _obj({
        "requirement": _str("one sub-requirement of the original request"),
        "status": {"type": "string", "enum": ["done", "partial", "missing"]},
        "note": _str("brief explanation"),
    })},
    "danger_flags": {"type": "array", "items": _obj({
        "severity": {"type": "string", "enum": ["critical", "warning", "info"]},
        "issue": _str("short issue name"),
        "location": _str("line number or description"),
        "detail": _str("explanation of the danger"),
    })},
    "completeness_issues": {"type": "array", "items": _obj({
        "location": _str("line number or description"),
        "issue": _str("short issue name"),
        "detail": _str("explanation"),
    })},
})


def _parse_verification(raw: str) -> dict:
    """Parse and sanity-check the model's JSON. Raises ValueError rather than return a bogus result."""
    raw = raw.strip()
    if raw.startswith("```"):
        raw = raw.split("```")[1]
        if raw.startswith("json"):
            raw = raw[4:]
    raw = raw.strip()
    try:
        result = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ValueError("Could not parse verification result. Please try again.") from exc

    if not isinstance(result, dict):
        raise ValueError("Could not parse verification result. Please try again.")
    score = result.get("overall_score")
    if isinstance(score, str) and score.strip().isdigit():
        score = int(score.strip())
    if isinstance(score, bool) or not isinstance(score, (int, float)) or not 0 <= score <= 100:
        raise ValueError("Verification result was incomplete (no valid score). Please try again.")
    result["overall_score"] = int(round(score))
    for field in ("requirement_breakdown", "danger_flags", "completeness_issues"):
        value = result.get(field)
        if value is None:
            result[field] = []
        elif not isinstance(value, list):
            raise ValueError("Verification result was incomplete. Please try again.")
    result.setdefault("summary", "")
    result.setdefault("detected_language", "")
    return result


def analyze(requirement: str, code: str, api_key: str) -> dict:
    client = _client(api_key)

    prompt = f"""You are a code verification assistant. A user asked an AI chatbot for code, and you need to check whether the code actually fulfills what they asked for, and flag any problems.

WHAT THE USER ASKED FOR:
{requirement}

THE CODE THEY RECEIVED:
{code}

Analyze this code carefully and return ONLY valid JSON in exactly this structure, with no other text before or after:

{{
  "summary": "2-3 sentence plain English verdict a non-technical person can understand",
  "overall_score": <integer 0-100>,
  "detected_language": "the programming language/framework detected",
  "requirement_breakdown": [
    {{"requirement": "<break the original request into individual sub-requirements>", "status": "done|partial|missing", "note": "<brief explanation>"}}
  ],
  "danger_flags": [
    {{"severity": "critical|warning|info", "issue": "<short issue name>", "location": "<line number or description>", "detail": "<explanation of the danger>"}}
  ],
  "completeness_issues": [
    {{"location": "<line number or description>", "issue": "<short issue name>", "detail": "<explanation>"}}
  ]
}}

Rules for analysis:
- Break the original requirement into distinct sub-requirements if it has multiple parts. If it's a single simple request, return just one item in requirement_breakdown.
- For danger_flags, specifically check for: hardcoded credentials/API keys/passwords, SQL injection vulnerabilities (raw string concatenation into queries), use of eval() or exec() or similar dynamic code execution, XSS vulnerabilities (unescaped user input rendered as HTML), insecure randomness for security-sensitive operations, missing authentication/authorization checks where clearly needed, command injection risks.
- For completeness_issues, check for: stub functions (empty bodies, only TODO comments, hardcoded return values that bypass real logic), commented-out code that appears load-bearing, missing error handling on file I/O, network calls, or parsing operations, incomplete conditional logic (missing else branches that are clearly needed).
- overall_score should reflect both requirement match AND safety/completeness — a perfect requirement match with a hardcoded API key should NOT score above 50.
- If no danger flags or completeness issues are found, return empty arrays for those fields, not omitted fields.
- Be specific and reference actual line numbers or code snippets where possible, not generic statements.
- Return ONLY the JSON object, no markdown code fences, no explanation text outside the JSON."""

    model = get_model()
    base = dict(
        model=model,
        messages=[{"role": "user", "content": prompt}],
        temperature=0,
        max_completion_tokens=VERIFY_MAX_COMPLETION_TOKENS,
        **reasoning_kwargs(model, VERIFY_REASONING_EFFORT),
    )
    strict_format = {
        "type": "json_schema",
        "json_schema": {"name": "verification_result", "strict": True, "schema": VERIFICATION_SCHEMA},
    }
    try:
        # Strongest guarantee: strict Structured Outputs (constrained decoding).
        response = client.chat.completions.create(response_format=strict_format, **base)
    except APIStatusError as exc:
        # A model configured via SOLIS_GROQ_MODEL may not support strict json_schema:
        # fall back to plain JSON mode. Anything else (incl. model-unavailable) propagates.
        if exc.status_code != 400 or is_model_unavailable(exc):
            raise
        response = client.chat.completions.create(response_format={"type": "json_object"}, **base)

    choice = response.choices[0]
    if choice.finish_reason == "length":
        raise ValueError("The verification ran out of space before finishing. Try a smaller code snippet.")
    return _parse_verification(choice.message.content or "")


def generate_correction_prompt(requirement: str, code: str, issues: dict, api_key: str) -> str:
    client = _client(api_key)

    problems = []

    for item in issues.get("requirement_breakdown", []):
        if item.get("status") in ("partial", "missing"):
            problems.append(
                f"- Requirement not fully met: \"{item.get('requirement')}\" — {item.get('note')}"
            )

    for flag in issues.get("danger_flags", []):
        problems.append(
            f"- Safety issue ({flag.get('severity')}): {flag.get('issue')} at {flag.get('location')} — {flag.get('detail')}"
        )

    for issue in issues.get("completeness_issues", []):
        problems.append(
            f"- Incomplete: {issue.get('issue')} at {issue.get('location')} — {issue.get('detail')}"
        )

    problems_text = "\n".join(problems)

    prompt = f"""You are helping someone write a follow-up message to their AI chatbot (like ChatGPT or Gemini) to get corrected code. They previously asked for code, received it, and a verification check found these specific issues.

ORIGINAL REQUEST:
{requirement}

CODE THAT WAS RECEIVED:
{code}

ISSUES FOUND:
{problems_text}

Write a single, clear, well-structured message that this person can copy and paste directly back into their chatbot conversation to get these issues fixed. The message should:
- Be written in first person, as if the user is speaking ("Please fix the following issues in the code you gave me...")
- Clearly list each specific issue that needs fixing, in plain language
- Include the original code at the end so the chatbot has it in context even in a fresh conversation, formatted in a code block
- Be direct and actionable, not vague
- Not apologize or hedge excessively — just clearly state what needs to change

Return ONLY the message text the user should copy and paste. Do not include any meta-commentary, explanation of what you're doing, or text like "Here's a prompt you can use:" — just the actual message itself, ready to copy directly."""

    model = get_model()
    # The message repeats the original code, so the budget scales with its length
    # (about 3 characters per token), plus room for reasoning.
    budget = min(32000, 3000 + len(code) // 3 + len(problems_text) // 3)
    response = client.chat.completions.create(
        model=model,
        messages=[{"role": "user", "content": prompt}],
        temperature=0.3,
        max_completion_tokens=budget,
        **reasoning_kwargs(model, "low"),
    )

    choice = response.choices[0]
    text = (choice.message.content or "").strip()
    if choice.finish_reason == "length" or not text:
        raise ValueError("Could not generate a complete correction prompt. Please try again.")
    return text
