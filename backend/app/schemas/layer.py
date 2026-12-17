"""Esquemas Pydantic de capas cartográficas de referencia (GeoJSON y WMS)."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from urllib.parse import urlparse
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.db.models import ReferenceLayerType


class ReferenceLayerCreate(BaseModel):
    """Carga útil para registrar una capa de referencia GeoJSON o WMS."""

    name: str = Field(..., min_length=2, max_length=200)
    layer_type: ReferenceLayerType
    source_url: str | None = Field(default=None, max_length=2000)
    wms_layers: str | None = Field(default=None, max_length=255)
    geojson_payload: dict[str, Any] | None = None
    style_config: dict[str, Any] = Field(default_factory=dict)
    visible_default: bool = True

    @model_validator(mode="after")
    def validate_by_layer_type(self) -> ReferenceLayerCreate:
        """Comprueba los requisitos mínimos según el tipo de capa (`geojson` o `wms`)."""
        if self.layer_type == ReferenceLayerType.GEOJSON:
            if not self.geojson_payload:
                raise ValueError(
                    "Las capas de tipo 'geojson' requieren 'geojson_payload'."
                )
        elif self.layer_type == ReferenceLayerType.WMS:
            if not self.source_url:
                raise ValueError("Las capas de tipo 'wms' requieren 'source_url'.")
            parsed = urlparse(self.source_url)
            if parsed.scheme not in {"http", "https"} or not parsed.netloc:
                raise ValueError(
                    "La URL WMS debe ser una dirección http:// o https:// válida."
                )
        return self


class ReferenceLayerRead(BaseModel):
    """Representación de una capa cartográfica de referencia."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    project_id: UUID
    name: str
    layer_type: ReferenceLayerType
    source_url: str | None
    wms_layers: str | None
    geojson_payload: dict[str, Any] | None
    style_config: dict[str, Any]
    visible_default: bool
    created_by: UUID | None
    created_at: datetime
    updated_at: datetime
