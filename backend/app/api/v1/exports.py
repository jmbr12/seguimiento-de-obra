"""Endpoints de exportación descargable (GeoJSON y CSV) restringidos a jefes/admin."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.api.deps import require_manager
from app.api.v1.inspections import apply_inspection_filters
from app.db.models import Inspection, InspectionStatus, User
from app.db.session import get_db
from app.services.export_service import build_csv_export, build_geojson_feature_collection

router = APIRouter(prefix="/exports", tags=["Exportación"])


def _query_filtered_inspections(
    db: Session,
    *,
    project_id: uuid.UUID | None,
    front_id: uuid.UUID | None,
    inspection_status: InspectionStatus | None,
    user_id: uuid.UUID | None,
    date_from: str | None,
    date_to: str | None,
    q: str | None,
    bbox: str | None,
) -> list[Inspection]:
    stmt = apply_inspection_filters(
        select(Inspection).options(
            joinedload(Inspection.project),
            joinedload(Inspection.front),
            joinedload(Inspection.user),
        ),
        db,
        project_id=project_id,
        front_id=front_id,
        inspection_status=inspection_status,
        user_id=user_id,
        date_from=date_from,
        date_to=date_to,
        q=q,
        bbox=bbox,
    ).order_by(Inspection.captured_at.desc())
    return list(db.scalars(stmt).all())


@router.get("/geojson")
def export_inspections_geojson(
    project_id: uuid.UUID | None = Query(default=None),
    front_id: uuid.UUID | None = Query(default=None),
    inspection_status: InspectionStatus | None = Query(default=None, alias="status"),
    user_id: uuid.UUID | None = Query(default=None),
    date_from: str | None = Query(default=None),
    date_to: str | None = Query(default=None),
    q: str | None = Query(default=None),
    bbox: str | None = Query(default=None),
    include_unlocated: bool = Query(default=True),
    db: Session = Depends(get_db),
    _: User = Depends(require_manager),
) -> Response:
    """Exporta las inspecciones filtradas en formato GeoJSON descargable para QGIS/GIS."""
    rows = _query_filtered_inspections(
        db,
        project_id=project_id,
        front_id=front_id,
        inspection_status=inspection_status,
        user_id=user_id,
        date_from=date_from,
        date_to=date_to,
        q=q,
        bbox=bbox,
    )
    fc = build_geojson_feature_collection(
        rows,
        include_unlocated=include_unlocated,
        include_extended=True,
        total_matching=len(rows),
    )
    stamp = datetime.now(UTC).strftime("%Y%m%d_%H%M")
    body = json.dumps(fc, ensure_ascii=False, indent=2).encode("utf-8")
    return Response(
        content=body,
        media_type="application/geo+json; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="inspecciones_{stamp}.geojson"'
        },
    )


@router.get("/csv")
def export_inspections_csv(
    project_id: uuid.UUID | None = Query(default=None),
    front_id: uuid.UUID | None = Query(default=None),
    inspection_status: InspectionStatus | None = Query(default=None, alias="status"),
    user_id: uuid.UUID | None = Query(default=None),
    date_from: str | None = Query(default=None),
    date_to: str | None = Query(default=None),
    q: str | None = Query(default=None),
    bbox: str | None = Query(default=None),
    db: Session = Depends(get_db),
    _: User = Depends(require_manager),
) -> Response:
    """Exporta las inspecciones filtradas en CSV UTF-8 con BOM y delimitador `;`."""
    rows = _query_filtered_inspections(
        db,
        project_id=project_id,
        front_id=front_id,
        inspection_status=inspection_status,
        user_id=user_id,
        date_from=date_from,
        date_to=date_to,
        q=q,
        bbox=bbox,
    )
    csv_bytes = build_csv_export(rows)
    stamp = datetime.now(UTC).strftime("%Y%m%d_%H%M")
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="inspecciones_{stamp}.csv"'
        },
    )
