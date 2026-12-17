"""Endpoints de gestión de capas cartográficas de referencia (GeoJSON y WMS)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_manager
from app.db.models import Project, ReferenceLayer, ReferenceLayerType, User
from app.db.session import get_db
from app.schemas.layer import ReferenceLayerCreate, ReferenceLayerRead
from app.services.audit_service import record_audit_log
from app.services.geo_service import (
    GeoValidationError,
    make_polygon_bbox_geom,
    validate_and_compute_geojson_bbox,
)

router = APIRouter(prefix="/projects/{project_id}/layers", tags=["Capas de Referencia"])


@router.get("", response_model=list[ReferenceLayerRead])
def list_reference_layers(
    project_id: uuid.UUID,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
) -> list[ReferenceLayerRead]:
    """Lista las capas cartográficas de referencia asociadas a un proyecto."""
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Proyecto no encontrado.",
        )

    layers = db.scalars(
        select(ReferenceLayer)
        .where(ReferenceLayer.project_id == project_id)
        .order_by(ReferenceLayer.created_at.asc())
    ).all()
    return [ReferenceLayerRead.model_validate(layer) for layer in layers]


@router.post("", response_model=ReferenceLayerRead, status_code=status.HTTP_201_CREATED)
def create_reference_layer(
    project_id: uuid.UUID,
    payload: ReferenceLayerCreate,
    db: Session = Depends(get_db),
    manager_user: User = Depends(require_manager),
) -> ReferenceLayerRead:
    """Registra una nueva capa de referencia GeoJSON validada o un servicio WMS externo."""
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Proyecto no encontrado.",
        )

    is_pg = db.bind is not None and db.bind.dialect.name == "postgresql"
    bbox_geom = None
    if payload.layer_type == ReferenceLayerType.GEOJSON and payload.geojson_payload is not None:
        try:
            bbox = validate_and_compute_geojson_bbox(payload.geojson_payload)
        except GeoValidationError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"GeoJSON inválido: {exc}",
            ) from exc
        if bbox is not None:
            bbox_geom = make_polygon_bbox_geom(*bbox, use_wkt_element=is_pg)

    layer = ReferenceLayer(
        project_id=project_id,
        name=payload.name.strip(),
        layer_type=payload.layer_type,
        source_url=payload.source_url,
        wms_layers=payload.wms_layers,
        geojson_payload=payload.geojson_payload
        if payload.layer_type == ReferenceLayerType.GEOJSON
        else None,
        bbox_wgs84=bbox_geom,
        style_config=payload.style_config,
        visible_default=payload.visible_default,
        created_by=manager_user.id,
    )
    db.add(layer)
    db.flush()
    record_audit_log(
        db=db,
        entity_type="reference_layer",
        entity_id=layer.id,
        action="create",
        user_id=manager_user.id,
        changes={
            "project_id": project_id,
            "name": layer.name,
            "layer_type": layer.layer_type.value,
        },
    )
    db.commit()
    db.refresh(layer)
    return ReferenceLayerRead.model_validate(layer)


@router.delete("/{layer_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_reference_layer(
    project_id: uuid.UUID,
    layer_id: uuid.UUID,
    db: Session = Depends(get_db),
    manager_user: User = Depends(require_manager),
) -> Response:
    """Elimina una capa de referencia del proyecto."""
    layer = db.scalar(
        select(ReferenceLayer).where(
            ReferenceLayer.id == layer_id,
            ReferenceLayer.project_id == project_id,
        )
    )
    if layer is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Capa de referencia no encontrada.",
        )

    record_audit_log(
        db=db,
        entity_type="reference_layer",
        entity_id=layer.id,
        action="delete",
        user_id=manager_user.id,
        changes={"name": layer.name, "layer_type": layer.layer_type.value},
    )
    db.delete(layer)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
