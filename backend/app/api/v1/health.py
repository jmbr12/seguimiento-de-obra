"""Endpoint de comprobación de salud del servicio y conexión a base de datos."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.db.session import get_db

router = APIRouter(tags=["Salud"])


@router.get("/health")
def health_check(
    response: Response,
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Comprueba conectividad básica con PostgreSQL/PostGIS."""
    try:
        db.execute(text("SELECT 1"))
        return {"status": "ok", "database": "ok"}
    except Exception:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return {"status": "ok", "database": "error"}
