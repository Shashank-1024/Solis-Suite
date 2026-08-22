"""
Solis verification engine.

Sends a user's original requirement and the AI-generated code they received to
the Groq API (llama-3.3-70b-versatile) and returns a structured JSON analysis
covering requirement match, safety/danger flags, and completeness issues.

Same prompt structure as Veritas v0.1/v0.2 — the Groq API key is passed in as
a parameter here instead of read from the environment, since it varies per user
(shared free-tier key vs. a user's own bring-your-own-key).
"""

import json
from groq import Groq, APIConnectionError, RateLimitError, APIStatusError


def analyze(requirement: str, code: str, api_key: str) -> dict:
    client = Groq(api_key=api_key)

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

    try:
        response = client.chat.completions.create(
            model="llama-3.3-70b-versatile",
            messages=[{"role": "user", "content": prompt}],
            temperature=0,
            max_tokens=2000,
        )
    except (APIConnectionError, RateLimitError, APIStatusError):
        raise

    raw = response.choices[0].message.content.strip()

    if raw.startswith("```"):
        raw = raw.split("```")[1]
        if raw.startswith("json"):
            raw = raw[4:]
    raw = raw.strip()

    try:
        result = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ValueError("Could not parse verification result. Please try again.") from exc

    return result


def generate_correction_prompt(requirement: str, code: str, issues: dict, api_key: str) -> str:
    client = Groq(api_key=api_key)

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

    try:
        response = client.chat.completions.create(
            model="llama-3.3-70b-versatile",
            messages=[{"role": "user", "content": prompt}],
            temperature=0.3,
            max_tokens=1200,
        )
    except (APIConnectionError, RateLimitError, APIStatusError):
        raise

    return response.choices[0].message.content.strip()
