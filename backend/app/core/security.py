"""Utilidades criptográficas: hash Argon2id de contraseñas y emisión/validación JWT."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from app.core.config import get_settings

# Parámetros seguros Argon2id (OWASP recomendados)
_password_hasher = PasswordHasher(
    time_cost=3,
    memory_cost=65536,  # 64 MiB
    parallelism=4,
    hash_len=32,
    salt_len=16,
)


class TokenError(Exception):
    """Error producido al decodificar o validar un token JWT."""


def hash_password(plain_password: str) -> str:
    """Genera un hash Argon2id seguro para la contraseña proporcionada."""
    return _password_hasher.hash(plain_password)


def verify_password(plain_password: str, password_hash: str) -> bool:
    """Verifica si la contraseña en claro coincide con el hash Argon2id almacenado."""
    try:
        return _password_hasher.verify(password_hash, plain_password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def needs_password_rehash(password_hash: str) -> bool:
    """Indica si el hash almacenado debería recalcularse con los parámetros vigentes."""
    return _password_hasher.check_needs_rehash(password_hash)


def create_access_token(
    subject: str | UUID,
    role: str,
    expires_delta: timedelta | None = None,
) -> str:
    """Emite un JWT de acceso de corta duración."""
    settings = get_settings()
    now = datetime.now(UTC)
    expire = now + (expires_delta or timedelta(minutes=settings.JWT_ACCESS_TOKEN_EXPIRE_MINUTES))
    payload: dict[str, Any] = {
        "sub": str(subject),
        "role": role,
        "type": "access",
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }
    return jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def create_refresh_token(
    subject: str | UUID,
    role: str,
    expires_delta: timedelta | None = None,
) -> str:
    """Emite un JWT de renovación para almacenamiento en cookie HttpOnly."""
    settings = get_settings()
    now = datetime.now(UTC)
    expire = now + (expires_delta or timedelta(days=settings.JWT_REFRESH_TOKEN_EXPIRE_DAYS))
    payload: dict[str, Any] = {
        "sub": str(subject),
        "role": role,
        "type": "refresh",
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }
    return jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def decode_token(token: str, expected_type: str = "access") -> dict[str, Any]:
    """Valida firma, caducidad y tipo de un token JWT."""
    settings = get_settings()
    try:
        payload = jwt.decode(
            token,
            settings.JWT_SECRET_KEY,
            algorithms=[settings.JWT_ALGORITHM],
        )
    except jwt.ExpiredSignatureError as exc:
        raise TokenError("El token de sesión ha expirado.") from exc
    except jwt.InvalidTokenError as exc:
        raise TokenError("Token de autenticación inválido.") from exc

    token_type = payload.get("type")
    if token_type != expected_type:
        raise TokenError(f"Tipo de token inesperado: se esperaba '{expected_type}'.")

    if not payload.get("sub"):
        raise TokenError("El token no contiene identificador de usuario.")

    return payload
