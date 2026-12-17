"""Esquemas de usuarios y gestión de perfiles RBAC."""

from __future__ import annotations

from datetime import datetime
import re
from typing import Annotated
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from app.db.models import UserRole

_EMAIL_LOCAL_RE = re.compile(r"^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$")
_EMAIL_LABEL_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
_EMAIL_TLD_RE = re.compile(r"^[a-z]{2,63}$")


def validate_email_address(value: str) -> str:
    """Valida sintaxis de correo electrónico admitiendo dominios internos/demo como `.local`."""
    email = value.strip().lower()
    if not email or len(email) > 255 or email.count("@") != 1:
        raise ValueError("Dirección de correo electrónico inválida.")

    local_part, domain = email.split("@", 1)
    if (
        not local_part
        or len(local_part) > 64
        or local_part.startswith(".")
        or local_part.endswith(".")
        or ".." in local_part
        or not _EMAIL_LOCAL_RE.match(local_part)
    ):
        raise ValueError("Parte local del correo electrónico inválida.")

    labels = domain.split(".")
    if (
        not domain
        or len(domain) > 253
        or len(labels) < 2
        or not _EMAIL_TLD_RE.match(labels[-1])
        or any(not _EMAIL_LABEL_RE.match(label) for label in labels)
    ):
        raise ValueError("Dominio del correo electrónico inválido.")

    return email


EmailAddress = Annotated[str, AfterValidator(validate_email_address)]


class UserRead(BaseModel):
    """Representación pública de un usuario (sin hash de contraseña)."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    email: EmailAddress
    full_name: str
    role: UserRole
    is_active: bool
    created_at: datetime
    updated_at: datetime


class UserCreate(BaseModel):
    """Carga útil para alta de un nuevo usuario por un administrador."""

    email: EmailAddress
    full_name: str = Field(..., min_length=2, max_length=180)
    password: str = Field(..., min_length=8, max_length=128)
    role: UserRole = UserRole.INSPECTOR
    is_active: bool = True


class UserUpdate(BaseModel):
    """Carga útil para actualización parcial de usuario."""

    full_name: str | None = Field(default=None, min_length=2, max_length=180)
    password: str | None = Field(default=None, min_length=8, max_length=128)
    role: UserRole | None = None
    is_active: bool | None = None
