"""Semilla inicial idempotente de usuario administrador y proyecto demo genérico."""

from __future__ import annotations

import logging

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import hash_password
from app.db.models import Front, Project, User, UserRole
from app.db.session import SessionLocal
from app.services.geo_service import make_point_geom

logger = logging.getLogger(__name__)

# Centro genérico de referencia en España peninsular (WGS84, grados decimales)
DEMO_CENTER_LON = -1.1307
DEMO_CENTER_LAT = 37.9922

DEMO_FRONTS: list[dict[str, object]] = [
    {"code": "TR01", "slug": "tramo-01", "name": "Tramo 01 — Movimiento de tierras", "sort_order": 10},
    {"code": "TR02", "slug": "tramo-02", "name": "Tramo 02 — Firmes y drenaje", "sort_order": 20},
    {"code": "EST01", "slug": "estructura-01", "name": "Estructura 01 — Paso superior", "sort_order": 30},
]


def seed_initial_data(db: Session) -> dict[str, str]:
    """Crea de forma idempotente el administrador inicial y el proyecto demo con sus frentes."""
    settings = get_settings()
    summary: dict[str, str] = {}

    # 1. Usuario administrador inicial
    admin_email = settings.SEED_ADMIN_EMAIL.strip().lower()
    admin_user = db.scalar(select(User).where(User.email == admin_email))
    if admin_user is None:
        admin_user = User(
            email=admin_email,
            full_name=settings.SEED_ADMIN_NAME,
            password_hash=hash_password(settings.SEED_ADMIN_PASSWORD),
            role=UserRole.ADMIN,
            is_active=True,
        )
        db.add(admin_user)
        summary["admin"] = f"creado ({admin_email})"
    else:
        summary["admin"] = f"existente ({admin_email})"

    # 2. Proyecto demo genérico (EPSG:25830 - ETRS89 / UTM zona 30N)
    demo_project = db.scalar(select(Project).where(Project.slug == "proyecto-demo"))
    if demo_project is None:
        is_pg = db.bind is not None and db.bind.dialect.name == "postgresql"
        demo_project = Project(
            code="DEMO-01",
            slug="proyecto-demo",
            name="Proyecto Demo — Infraestructura Lineal",
            projected_srid=25830,
            default_center=make_point_geom(
                DEMO_CENTER_LON, DEMO_CENTER_LAT, srid=4326, use_wkt_element=is_pg
            ),
            default_zoom=14,
            is_active=True,
        )
        db.add(demo_project)
        db.flush()
        summary["project"] = "creado (proyecto-demo)"
    else:
        summary["project"] = "existente (proyecto-demo)"

    # 3. Frentes de ejemplo del proyecto demo
    created_fronts: list[str] = []
    for front_cfg in DEMO_FRONTS:
        code = str(front_cfg["code"])
        existing_front = db.scalar(
            select(Front).where(
                Front.project_id == demo_project.id,
                Front.code == code,
            )
        )
        if existing_front is None:
            db.add(
                Front(
                    project_id=demo_project.id,
                    code=code,
                    slug=str(front_cfg["slug"]),
                    name=str(front_cfg["name"]),
                    sort_order=int(front_cfg["sort_order"]),
                    is_active=True,
                )
            )
            created_fronts.append(code)

    db.commit()
    summary["fronts_created"] = ",".join(created_fronts) if created_fronts else "ninguno"
    logger.info("Seed inicial completado: %s", summary)
    return summary


def main() -> None:
    """Punto de entrada CLI (`python -m app.db.seed`)."""
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    with SessionLocal() as db:
        result = seed_initial_data(db)
        print(f"Semilla inicial aplicada correctamente: {result}")


if __name__ == "__main__":
    main()
