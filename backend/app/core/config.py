"""Configuración centralizada de la aplicación mediante variables de entorno."""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Annotated

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    """Parámetros operativos del backend cargados desde entorno o archivo `.env`."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # Identificación general
    APP_NAME: str = "Seguimiento de Obra API"
    APP_VERSION: str = "0.1.0"
    API_V1_PREFIX: str = "/api/v1"
    APP_ENV: str = "development"

    # Base de datos PostgreSQL + PostGIS (psycopg v3)
    DATABASE_URL: str = "postgresql+psycopg://postgres:postgres@db:5432/seguimiento_obra"

    # Autenticación JWT
    JWT_SECRET_KEY: str = "cambia-esta-clave-secreta-en-produccion-minimo-32-caracteres"
    JWT_ALGORITHM: str = "HS256"
    JWT_ACCESS_TOKEN_EXPIRE_MINUTES: int = Field(default=30, ge=1)
    JWT_REFRESH_TOKEN_EXPIRE_DAYS: int = Field(default=14, ge=1)
    COOKIE_SECURE: bool = False
    COOKIE_SAMESITE: str = "lax"

    # CORS (admite cadena separada por comas o array JSON)
    CORS_ORIGINS: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: [
            "http://localhost:5173",
            "http://localhost:8080",
            "http://127.0.0.1:5173",
            "http://127.0.0.1:8080",
        ]
    )

    # Almacenamiento de fotografías y miniaturas
    MEDIA_ROOT: Path = Path("/data/media")
    MAX_UPLOAD_SIZE_BYTES: int = 20 * 1024 * 1024  # 20 MB
    THUMBNAIL_MAX_WIDTH_PX: int = 400
    USE_X_ACCEL_REDIRECT: bool = False
    X_ACCEL_INTERNAL_PREFIX: str = "/internal-media"

    # Semilla inicial idempotente (usuario administrador y proyecto demo)
    AUTO_SEED_ON_STARTUP: bool = True
    SEED_ADMIN_EMAIL: str = "admin@obra-demo.local"
    SEED_ADMIN_PASSWORD: str = "AdminDemo2026!"
    SEED_ADMIN_NAME: str = "Administrador Obra Demo"

    @field_validator("CORS_ORIGINS", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: str | list[str]) -> list[str]:
        """Normaliza `CORS_ORIGINS` desde lista JSON o texto separado por comas."""
        if isinstance(value, list):
            return [str(item).strip() for item in value if str(item).strip()]
        if isinstance(value, str):
            raw = value.strip()
            if not raw:
                return []
            if raw.startswith("["):
                parsed = json.loads(raw)
                if isinstance(parsed, list):
                    return [str(item).strip() for item in parsed if str(item).strip()]
            return [item.strip() for item in raw.split(",") if item.strip()]
        return []

    @field_validator("DATABASE_URL", mode="before")
    @classmethod
    def normalize_database_url(cls, value: str) -> str:
        """Asegura el dialecto `postgresql+psycopg://` si se aporta `postgresql://`."""
        if isinstance(value, str) and value.startswith("postgresql://"):
            return value.replace("postgresql://", "postgresql+psycopg://", 1)
        return value


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Devuelve la instancia cacheada de configuración."""
    return Settings()
