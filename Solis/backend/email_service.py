"""Feedback email over SMTP (Gmail, STARTTLS on 587).

Runs synchronously inside the request: no background threads, so nothing outlives a serverless
function invocation. A 15 s timeout keeps a slow SMTP server from hanging the request.
"""
import os
import smtplib
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

SMTP_HOST = "smtp.gmail.com"
SMTP_PORT = 587
SMTP_TIMEOUT_SECONDS = 15


def _one_line(value: str, limit: int = 120) -> str:
    # Header values must not contain line breaks (header injection).
    return " ".join(str(value).split())[:limit]


def send_feedback_email(user_name: str, user_email: str, message: str):
    sender_email = os.environ.get("SOLIS_FEEDBACK_EMAIL")
    sender_password = os.environ.get("SOLIS_FEEDBACK_EMAIL_APP_PASSWORD")
    recipient_email = sender_email  # sends to yourself

    if not sender_email or not sender_password:
        raise ValueError("Feedback email not configured.")

    msg = MIMEMultipart()
    msg["From"] = sender_email
    msg["To"] = recipient_email
    msg["Subject"] = f"Solis Feedback from {_one_line(user_name)}"

    body = f"From: {_one_line(user_name)} ({_one_line(user_email)})\n\n{message}"
    msg.attach(MIMEText(body, "plain", "utf-8"))

    with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=SMTP_TIMEOUT_SECONDS) as server:
        server.starttls()
        server.login(sender_email, sender_password)
        server.send_message(msg)
