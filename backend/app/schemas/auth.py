"""Esquemas de autenticación JWT."""

from __future__ import annotations

from pydantic import BaseModel, Field

from app.schemas.user import EmailAddress, UserRead


class LoginRequest(BaseModel):
    """Credenciales de inicio de sesión."""

    email: EmailAddress
    password: str = Field(..., min_length=1, max_length=128)


class RefreshRequest(BaseModel):
    """Cuerpo opcional de respaldo cuando el cliente no envía cookie HttpOnly."""

    refresh_token: str | None = None


class TokenResponse(BaseModel):
    """Respuesta estándar de inicio de sesión y renovación de token."""

    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserRead
