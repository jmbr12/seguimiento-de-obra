"""Punto de entrada principal de la aplicación FastAPI de Seguimiento de Obra."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.router import api_router
from app.core.config import get_settings
from app.db.seed import seed_initial_data
from app.db.session import SessionLocal

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    """Inicializa almacenamiento local y aplica semilla idempotente al arrancar."""
    settings = get_settings()
    try:
        settings.MEDIA_ROOT.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        logger.warning("No se pudo crear MEDIA_ROOT (%s): %s", settings.MEDIA_ROOT, exc)

    if settings.AUTO_SEED_ON_STARTUP:
        try:
            with SessionLocal() as db:
                seed_initial_data(db)
        except Exception as exc:
            logger.warning(
                "Semilla automática omitida en arranque (verifique migraciones Alembic): %s",
                exc,
            )

    yield


def create_app() -> FastAPI:
    """Factoría de aplicación FastAPI configurable para producción y pruebas."""
    settings = get_settings()
    api_prefix = settings.API_V1_PREFIX.rstrip("/")
    is_prod = settings.APP_ENV.strip().lower() == "production"

    application = FastAPI(
        title=settings.APP_NAME,
        version=settings.APP_VERSION,
        description=(
            "API REST geoespacial para captura fotográfica móvil offline-first "
            "y visor GIS de seguimiento de obra."
        ),
        docs_url=None if is_prod else f"{api_prefix}/docs",
        redoc_url=None if is_prod else f"{api_prefix}/redoc",
        openapi_url=None if is_prod else f"{api_prefix}/openapi.json",
        lifespan=lifespan,
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.CORS_ORIGINS,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Content-Disposition"],
    )

    application.include_router(api_router, prefix=settings.API_V1_PREFIX)
    return application


app = create_app()
