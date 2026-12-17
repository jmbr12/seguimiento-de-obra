"""Esquemas Pydantic de inspecciones de campo."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.config import get_settings
from app.db.models import Inspection, InspectionStatus, LocationSource


class InspectionCreateMetadata(BaseModel):
    """Metadatos JSON recibidos en el campo `metadata` del multipart de captura."""

    client_uuid: UUID
    project_id: UUID
    front_id: UUID
    pk_raw: str | None = Field(default=None, max_length=40)
    status: InspectionStatus
    note: str = Field(default="", max_length=4000)
    captured_at: datetime
    lon_wgs84: float | None = Field(default=None, ge=-180.0, le=180.0)
    lat_wgs84: float | None = Field(default=None, ge=-90.0, le=90.0)
    altitude_m: float | None = None
    gps_accuracy_m: float | None = Field(default=None, ge=0.0)
    location_source: LocationSource = LocationSource.NONE
    client_exif: dict[str, Any] | None = None

    @model_validator(mode="after")
    def check_coords_pair(self) -> InspectionCreateMetadata:
        """Exige que longitud y latitud se suministren como par completo."""
        if (self.lon_wgs84 is None) != (self.lat_wgs84 is None):
            raise ValueError(
                "Debe proporcionar simultáneamente 'lon_wgs84' y 'lat_wgs84'."
            )
        return self


class InspectionUpdate(BaseModel):
    """Campos editables de una inspección existente."""

    front_id: UUID | None = None
    pk_raw: str | None = Field(default=None, max_length=40)
    status: InspectionStatus | None = None
    note: str | None = Field(default=None, max_length=4000)
    lon_wgs84: float | None = Field(default=None, ge=-180.0, le=180.0)
    lat_wgs84: float | None = Field(default=None, ge=-90.0, le=90.0)
    altitude_m: float | None = None
    gps_accuracy_m: float | None = Field(default=None, ge=0.0)
    location_source: LocationSource | None = None

    @model_validator(mode="after")
    def check_coords_pair(self) -> InspectionUpdate:
        """Evita actualizaciones parciales con una sola coordenada."""
        if (self.lon_wgs84 is None) != (self.lat_wgs84 is None):
            raise ValueError(
                "Para actualizar la ubicación debe enviar 'lon_wgs84' y 'lat_wgs84' juntos."
            )
        return self


class InspectionRead(BaseModel):
    """Representación completa de una inspección de campo."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    short_code: str
    client_uuid: UUID
    project_id: UUID
    front_id: UUID
    front_name: str
    front_code: str
    user_id: UUID
    inspector_name: str
    pk_raw: str | None
    pk_meters: float | None
    status: InspectionStatus
    note: str
    captured_at: datetime
    synced_at: datetime
    lon_wgs84: float | None
    lat_wgs84: float | None
    x_utm: float | None
    y_utm: float | None
    projected_srid: int
    altitude_m: float | None
    gps_accuracy_m: float | None
    location_source: LocationSource
    photo_url: str
    thumb_url: str
    file_size_bytes: int
    width_px: int
    height_px: int
    sha256: str
    exif_metadata: dict[str, Any] | None
    created_at: datetime
    updated_at: datetime

    @classmethod
    def from_orm_inspection(cls, inspection: Inspection) -> InspectionRead:
        """Serializa un modelo `Inspection` con relaciones y URLs autenticadas."""
        api_prefix = get_settings().API_V1_PREFIX.rstrip("/")
        projected_srid = inspection.project.projected_srid if inspection.project else 25830
        return cls(
            id=inspection.id,
            short_code=inspection.short_code,
            client_uuid=inspection.client_uuid,
            project_id=inspection.project_id,
            front_id=inspection.front_id,
            front_name=inspection.front.name if inspection.front else "",
            front_code=inspection.front.code if inspection.front else "",
            user_id=inspection.user_id,
            inspector_name=inspection.user.full_name if inspection.user else "",
            pk_raw=inspection.pk_raw,
            pk_meters=float(inspection.pk_meters) if inspection.pk_meters is not None else None,
            status=inspection.status,
            note=inspection.note,
            captured_at=inspection.captured_at,
            synced_at=inspection.synced_at,
            lon_wgs84=round(inspection.lon_wgs84, 7) if inspection.lon_wgs84 is not None else None,
            lat_wgs84=round(inspection.lat_wgs84, 7) if inspection.lat_wgs84 is not None else None,
            x_utm=round(inspection.x_utm, 3) if inspection.x_utm is not None else None,
            y_utm=round(inspection.y_utm, 3) if inspection.y_utm is not None else None,
            projected_srid=projected_srid,
            altitude_m=inspection.altitude_m,
            gps_accuracy_m=inspection.gps_accuracy_m,
            location_source=inspection.location_source,
            photo_url=f"{api_prefix}/inspections/{inspection.id}/photo",
            thumb_url=f"{api_prefix}/inspections/{inspection.id}/thumb",
            file_size_bytes=inspection.file_size_bytes,
            width_px=inspection.width_px,
            height_px=inspection.height_px,
            sha256=inspection.sha256,
            exif_metadata=inspection.exif_metadata,
            created_at=inspection.created_at,
            updated_at=inspection.updated_at,
        )


class InspectionListResponse(BaseModel):
    """Respuesta paginada del listado de inspecciones."""

    items: list[InspectionRead]
    total: int
    limit: int
    offset: int
