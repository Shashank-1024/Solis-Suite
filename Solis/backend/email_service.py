import smtplib
import os
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart

def send_feedback_email(user_name: str, user_email: str, message: str):
    sender_email = os.environ.get("SOLIS_FEEDBACK_EMAIL")
    sender_password = os.environ.get("SOLIS_FEEDBACK_EMAIL_APP_PASSWORD")
    recipient_email = os.environ.get("SOLIS_FEEDBACK_EMAIL")  # sends to yourself

    if not sender_email or not sender_password:
        raise ValueError("Feedback email not configured.")

    msg = MIMEMultipart()
    msg["From"] = sender_email
    msg["To"] = recipient_email
    msg["Subject"] = f"Solis Feedback from {user_name}"

    body = f"From: {user_name} ({user_email})\n\n{message}"
    msg.attach(MIMEText(body, "plain"))

    with smtplib.SMTP("smtp.gmail.com", 587) as server:
        server.starttls()
        server.login(sender_email, sender_password)
        server.send_message(msg)
