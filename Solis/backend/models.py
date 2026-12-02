from typing import Literal, Optional

from pydantic import BaseModel, EmailStr, Field, field_validator

ExperienceLevel = Literal["beginner", "intermediate", "expert"]


def _bcrypt_safe(password: str) -> str:
    # bcrypt only uses the first 72 bytes; refuse longer passwords instead of silently truncating.
    if len(password.encode("utf-8")) > 72:
        raise ValueError("Password is too long (max 72 bytes).")
    return password


class RegisterRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    username: str = Field(min_length=2, max_length=40)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    experience_level: ExperienceLevel
    groq_api_key: Optional[str] = Field(default=None, max_length=200)

    _pw = field_validator("password")(_bcrypt_safe)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class VerifyRequest(BaseModel):
    requirement: str = Field(max_length=10_000)
    code: str  # length checked in the endpoint with a friendlier message


class CorrectionPromptRequest(BaseModel):
    requirement: str = Field(max_length=10_000)
    code: str = Field(max_length=50_000)
    issues: dict
    verification_id: Optional[str] = Field(default=None, max_length=64)


class UpdateSettingsRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    username: Optional[str] = Field(default=None, min_length=2, max_length=40)
    experience_level: Optional[ExperienceLevel] = None
    groq_api_key: Optional[str] = Field(default=None, max_length=200)


class TestGroqKeyRequest(BaseModel):
    api_key: str = Field(max_length=200)


class FeedbackRequest(BaseModel):
    message: str
