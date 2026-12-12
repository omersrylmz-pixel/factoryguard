from __future__ import annotations

import uuid

from pydantic import BaseModel, EmailStr, Field


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=256)
    totp_code: str | None = Field(default=None, max_length=16)


class OrganizationMembershipOut(BaseModel):
    id: uuid.UUID
    name: str
    role: str


class UserOut(BaseModel):
    id: uuid.UUID
    email: str
    full_name: str
    mfa_enabled: bool = False


class MfaSetupOut(BaseModel):
    secret: str
    otpauth_uri: str
    mfa_enabled: bool


class MfaCodeRequest(BaseModel):
    code: str = Field(min_length=6, max_length=12)


class MeResponse(BaseModel):
    user: UserOut
    organizations: list[OrganizationMembershipOut]


class TokenResponse(MeResponse):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
