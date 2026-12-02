"""
Single place for Optima's Groq model configuration and calls.

The model comes from the optional GROQ_MODEL variable in Optima's .env and
defaults to openai/gpt-oss-120b. Changing models never needs a code change.

gpt-oss-120b is a reasoning model. On Groq its reasoning is returned in a
separate `reasoning` field (never in message.content); we also send
include_reasoning=False so it is not returned at all. Reasoning tokens DO count
against max_completion_tokens, so budgets here include headroom for reasoning,
and a truncated answer (finish_reason == "length") is reported as an error
instead of being parsed.
"""

from __future__ import annotations

import os
from pathlib import Path

DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b"
MODEL_ENV_VAR = "GROQ_MODEL"
MODELS_DOCS_URL = "console.groq.com/docs/models"

# Models that accept reasoning_effort / include_reasoning (Groq rejects them elsewhere).
_REASONING_PREFIXES = ("openai/gpt-oss", "qwen/qwen3")


class GroqCallError(RuntimeError):
    """A Groq call failed. str(exc) is a short, user-facing message (never contains a key)."""


def _model_from_env_file() -> str:
    """Read only the GROQ_MODEL line from Optima's .env (for processes that did not load it)."""
    env_file = Path(__file__).parent / ".env"
    try:
        for line in env_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line.startswith(MODEL_ENV_VAR + "="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    except OSError:
        pass
    return ""


def get_model() -> str:
    """The Groq model to use: GROQ_MODEL from the environment or Optima's .env, else the default."""
    if MODEL_ENV_VAR in os.environ:
        return os.environ[MODEL_ENV_VAR].strip() or DEFAULT_GROQ_MODEL
    return _model_from_env_file() or DEFAULT_GROQ_MODEL


def is_reasoning_model(model: str) -> bool:
    return model.startswith(_REASONING_PREFIXES)


def describe_error(exc: Exception, model: str | None = None) -> str:
    """Map a Groq SDK exception to a friendly message without echoing request data."""
    model = model or get_model()
    status = getattr(exc, "status_code", None)
    body = getattr(exc, "body", None)
    err = body.get("error", body) if isinstance(body, dict) else {}
    code = (err.get("code") or "") if isinstance(err, dict) else ""
    message = (err.get("message") or "") if isinstance(err, dict) else ""
    name = type(exc).__name__

    if code in ("model_not_found", "model_decommissioned") or (
        status in (400, 404) and "model" in message.lower()
        and ("not exist" in message or "decommission" in message or "not supported" in message)
    ):
        return (f"Groq model '{model}' is unavailable. Set {MODEL_ENV_VAR} to a current model, "
                f"see {MODELS_DOCS_URL}")
    if status == 401 or name == "AuthenticationError":
        return "Groq rejected the API key (401). Check that the key is correct and active."
    if status == 429 or name == "RateLimitError":
        return "Groq rate limit reached (429). Wait a minute and try again."
    if name in ("APIConnectionError", "APITimeoutError"):
        return "Could not reach Groq (network error or timeout). Check your connection and try again."
    if status is not None:
        return f"Groq returned an error (HTTP {status}). Try again in a moment."
    return f"Groq call failed: {name}"


def complete(
    messages: list[dict],
    *,
    api_key: str | None = None,
    max_completion_tokens: int,
    temperature: float | None = None,
    reasoning_effort: str | None = "low",
    response_format: dict | None = None,
    timeout: float = 60.0,
) -> str:
    """Run one chat completion and return only the final answer text.

    Raises GroqCallError with a friendly message on any API failure or truncation.
    """
    from groq import Groq

    model = get_model()
    kwargs: dict = {
        "model": model,
        "messages": messages,
        "max_completion_tokens": max_completion_tokens,
    }
    if temperature is not None:
        kwargs["temperature"] = temperature
    if response_format is not None:
        kwargs["response_format"] = response_format
    if is_reasoning_model(model):
        if reasoning_effort:
            kwargs["reasoning_effort"] = reasoning_effort
        if model.startswith("openai/gpt-oss"):
            kwargs["include_reasoning"] = False
        else:
            kwargs["reasoning_format"] = "hidden"

    try:
        client = Groq(api_key=api_key or os.environ.get("GROQ_API_KEY"), timeout=timeout, max_retries=1)
        resp = client.chat.completions.create(**kwargs)
    except Exception as exc:  # groq.APIError subclasses and network errors
        raise GroqCallError(describe_error(exc, model)) from None

    choice = resp.choices[0]
    content = (choice.message.content or "").strip()
    if choice.finish_reason == "length":
        raise GroqCallError(
            f"Groq model '{model}' ran out of output tokens before finishing its answer. Try again, "
            "or analyse fewer commits at once."
        )
    if not content:
        raise GroqCallError(f"Groq model '{model}' returned an empty answer. Try again.")
    return content
