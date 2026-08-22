from pydantic import BaseModel, EmailStr
from typing import Optional


class RegisterRequest(BaseModel):
    name: str
    username: str
    email: EmailStr
    password: str
    experience_level: str  # "beginner" | "intermediate" | "expert"
    groq_api_key: Optional[str] = None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class VerifyRequest(BaseModel):
    requirement: str
    code: str


class CorrectionPromptRequest(BaseModel):
    requirement: str
    code: str
    issues: dict
    verification_id: Optional[str] = None


class UpdateSettingsRequest(BaseModel):
    name: Optional[str] = None
    username: Optional[str] = None
    experience_level: Optional[str] = None
    groq_api_key: Optional[str] = None


class TestGroqKeyRequest(BaseModel):
    api_key: str


class FeedbackRequest(BaseModel):
    message: str
