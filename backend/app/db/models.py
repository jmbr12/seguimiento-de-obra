"""Modelos ORM y enumeraciones del dominio de Seguimiento de Obra."""

from __future__ import annotations

import enum
import uuid
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from geoalchemy2 import Geometry
from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Integer,
    Numeric,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base


def utcnow() -> datetime:
    """Devuelve la marca temporal UTC actual con zona horaria explícita."""
    return datetime.now(UTC)


JSONBCompat = JSON().with_variant(JSONB(), "postgresql")
BigIntPKCompat = BigInteger().with_variant(Integer(), "sqlite")
Point4326 = Text().with_variant(
    Geometry(geometry_type="POINT", srid=4326, spatial_index=False),
    "postgresql",
)
# SRID libre (-1 -> geometry(POINT)) para admitir cualquier projected_srid por proyecto
PointUTM = Text().with_variant(
    Geometry(geometry_type="POINT", srid=-1, spatial_index=False),
    "postgresql",
)
Polygon4326 = Text().with_variant(
    Geometry(geometry_type="POLYGON", srid=4326, spatial_index=False),
    "postgresql",
)


class UserRole(str, enum.Enum):
    """Perfiles de autorización del sistema."""

    INSPECTOR = "inspector"
    JEFE_UNIDAD = "jefe_unidad"
    ADMIN = "admin"


class InspectionStatus(str, enum.Enum):
    """Clasificación operativa de cada registro fotográfico de campo."""

    INCIDENCIA = "incidencia"
    AVANCE = "avance"
    CONTROL_CALIDAD = "control_calidad"
    PENDIENTE = "pendiente"


class LocationSource(str, enum.Enum):
    """Origen de la georreferenciación asociada a una inspección."""

    EXIF_GPS = "exif_gps"
    BROWSER_GPS = "browser_gps"
    MANUAL_MAP = "manual_map"
    PK_ONLY = "pk_only"
    NONE = "none"


class ReferenceLayerType(str, enum.Enum):
    """Tipos de capas cartográficas de referencia admitidas en el visor GIS."""

    GEOJSON = "geojson"
    WMS = "wms"


class User(Base):
    """Usuario autenticado con control de acceso basado en rol."""

    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    full_name: Mapped[str] = mapped_column(String(180), nullable=False)
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)
    role: Mapped[UserRole] = mapped_column(
        Enum(
            UserRole,
            name="user_role",
            values_callable=lambda obj: [e.value for e in obj],
        ),
        nullable=False,
        default=UserRole.INSPECTOR,
    )
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    inspections: Mapped[list[Inspection]] = relationship(back_populates="user")


class Project(Base):
    """Proyecto u obra sobre la que se agrupan frentes, inspecciones y capas."""

    __tablename__ = "projects"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    code: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    slug: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    projected_srid: Mapped[int] = mapped_column(Integer, nullable=False, default=25830)
    default_center: Mapped[Any | None] = mapped_column(Point4326, nullable=True)
    default_zoom: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=14)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    fronts: Mapped[list[Front]] = relationship(
        back_populates="project", cascade="all, delete-orphan"
    )
    inspections: Mapped[list[Inspection]] = relationship(back_populates="project")
    reference_layers: Mapped[list[ReferenceLayer]] = relationship(
        back_populates="project", cascade="all, delete-orphan"
    )


class Front(Base):
    """Frente de trabajo, tramo o estructura perteneciente a un proyecto."""

    __tablename__ = "fronts"
    __table_args__ = (
        UniqueConstraint("project_id", "code", name="uq_fronts_project_code"),
        UniqueConstraint("project_id", "slug", name="uq_fronts_project_slug"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    code: Mapped[str] = mapped_column(String(40), nullable=False)
    slug: Mapped[str] = mapped_column(String(80), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    project: Mapped[Project] = relationship(back_populates="fronts")
    inspections: Mapped[list[Inspection]] = relationship(back_populates="front")


class Inspection(Base):
    """Registro fotográfico de inspección de campo con doble coordenada y borrado lógico."""

    __tablename__ = "inspections"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    short_code: Mapped[str] = mapped_column(String(12), unique=True, nullable=False)
    client_uuid: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), unique=True, nullable=False)
    project_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="RESTRICT"), nullable=False
    )
    front_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("fronts.id", ondelete="RESTRICT"), nullable=False
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )

    pk_raw: Mapped[str | None] = mapped_column(String(40), nullable=True)
    pk_meters: Mapped[Decimal | None] = mapped_column(Numeric(10, 3), nullable=True)
    status: Mapped[InspectionStatus] = mapped_column(
        Enum(
            InspectionStatus,
            name="inspection_status",
            values_callable=lambda obj: [e.value for e in obj],
        ),
        nullable=False,
    )
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")

    captured_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    synced_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )

    # Coordenadas y geometrías PostGIS (WGS84 grados decimales + UTM proyectado en metros)
    geom_wgs84: Mapped[Any | None] = mapped_column(Point4326, nullable=True)
    geom_utm: Mapped[Any | None] = mapped_column(PointUTM, nullable=True)
    lon_wgs84: Mapped[float | None] = mapped_column(Float, nullable=True)
    lat_wgs84: Mapped[float | None] = mapped_column(Float, nullable=True)
    x_utm: Mapped[float | None] = mapped_column(Float, nullable=True)
    y_utm: Mapped[float | None] = mapped_column(Float, nullable=True)
    altitude_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    gps_accuracy_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    location_source: Mapped[LocationSource] = mapped_column(
        Enum(
            LocationSource,
            name="location_source",
            values_callable=lambda obj: [e.value for e in obj],
        ),
        nullable=False,
        default=LocationSource.NONE,
    )

    # Información de archivo de imagen y miniatura
    photo_path: Mapped[str] = mapped_column(String(512), nullable=False)
    thumb_path: Mapped[str] = mapped_column(String(512), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    width_px: Mapped[int] = mapped_column(Integer, nullable=False)
    height_px: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    exif_metadata: Mapped[dict[str, Any] | None] = mapped_column(JSONBCompat, nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    project: Mapped[Project] = relationship(back_populates="inspections")
    front: Mapped[Front] = relationship(back_populates="inspections")
    user: Mapped[User] = relationship(back_populates="inspections")


class ReferenceLayer(Base):
    """Capa cartográfica de referencia (GeoJSON embebido o servicio WMS externo)."""

    __tablename__ = "reference_layers"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    layer_type: Mapped[ReferenceLayerType] = mapped_column(
        Enum(
            ReferenceLayerType,
            name="reference_layer_type",
            values_callable=lambda obj: [e.value for e in obj],
        ),
        nullable=False,
    )
    source_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    wms_layers: Mapped[str | None] = mapped_column(String(255), nullable=True)
    geojson_payload: Mapped[dict[str, Any] | None] = mapped_column(JSONBCompat, nullable=True)
    bbox_wgs84: Mapped[Any | None] = mapped_column(Polygon4326, nullable=True)
    style_config: Mapped[dict[str, Any]] = mapped_column(
        JSONBCompat, nullable=False, default=dict
    )
    visible_default: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    project: Mapped[Project] = relationship(back_populates="reference_layers")


class AuditLog(Base):
    """Registro de auditoría de modificaciones y borrados lógicos."""

    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(BigIntPKCompat, primary_key=True, autoincrement=True)
    entity_type: Mapped[str] = mapped_column(String(64), nullable=False)
    entity_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    action: Mapped[str] = mapped_column(String(32), nullable=False)
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    changes_json: Mapped[dict[str, Any]] = mapped_column(
        JSONBCompat, nullable=False, default=dict
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
