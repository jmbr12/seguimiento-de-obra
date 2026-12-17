"""Esquemas de proyectos y frentes de trabajo."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.db.models import Project
from app.services.geo_service import extract_point_coords


class ProjectCreate(BaseModel):
    """Carga útil para creación de un proyecto."""

    code: str = Field(..., min_length=2, max_length=40)
    slug: str | None = Field(default=None, min_length=2, max_length=80)
    name: str = Field(..., min_length=2, max_length=200)
    projected_srid: int = Field(default=25830, ge=2000, le=99999)
    default_center_lon: float | None = Field(default=None, ge=-180.0, le=180.0)
    default_center_lat: float | None = Field(default=None, ge=-90.0, le=90.0)
    default_zoom: int = Field(default=14, ge=1, le=22)
    is_active: bool = True

    @model_validator(mode="after")
    def check_center_pair(self) -> ProjectCreate:
        """Verifica que longitud y latitud del centro se aporten juntas."""
        if (self.default_center_lon is None) != (self.default_center_lat is None):
            raise ValueError(
                "Debe indicar simultáneamente 'default_center_lon' y 'default_center_lat'."
            )
        return self


class ProjectRead(BaseModel):
    """Representación de proyecto con centro geográfico desglosado en WGS84."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    code: str
    slug: str
    name: str
    projected_srid: int
    default_center_lon: float | None = None
    default_center_lat: float | None = None
    default_zoom: int
    is_active: bool
    created_at: datetime
    updated_at: datetime

    @classmethod
    def from_orm_project(cls, project: Project) -> ProjectRead:
        """Convierte un modelo `Project` extrayendo `default_center` en lon/lat."""
        coords = extract_point_coords(project.default_center)
        return cls(
            id=project.id,
            code=project.code,
            slug=project.slug,
            name=project.name,
            projected_srid=project.projected_srid,
            default_center_lon=round(coords[0], 6) if coords else None,
            default_center_lat=round(coords[1], 6) if coords else None,
            default_zoom=project.default_zoom,
            is_active=project.is_active,
            created_at=project.created_at,
            updated_at=project.updated_at,
        )


class FrontCreate(BaseModel):
    """Carga útil para crear un frente o tramo dentro de un proyecto."""

    code: str = Field(..., min_length=1, max_length=40)
    slug: str | None = Field(default=None, min_length=1, max_length=80)
    name: str = Field(..., min_length=2, max_length=200)
    sort_order: int = Field(default=0, ge=0, le=10000)
    is_active: bool = True


class FrontUpdate(BaseModel):
    """Carga útil para actualización parcial de un frente."""

    code: str | None = Field(default=None, min_length=1, max_length=40)
    slug: str | None = Field(default=None, min_length=1, max_length=80)
    name: str | None = Field(default=None, min_length=2, max_length=200)
    sort_order: int | None = Field(default=None, ge=0, le=10000)
    is_active: bool | None = None


class FrontRead(BaseModel):
    """Representación de un frente de trabajo."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    project_id: UUID
    code: str
    slug: str
    name: str
    sort_order: int
    is_active: bool
    created_at: datetime
    updated_at: datetime
