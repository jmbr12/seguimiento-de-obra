"""Esquema inicial PostGIS para Seguimiento de Obra.

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-04-01 09:00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import geoalchemy2
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0001_initial_schema"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Crea extensiones PostGIS/pgcrypto/pg_trgm, enumeraciones, 6 tablas e índices."""
    op.execute("CREATE EXTENSION IF NOT EXISTS postgis")
    op.execute("CREATE EXTENSION IF NOT EXISTS pgcrypto")
    op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")

    user_role_enum = postgresql.ENUM(
        "inspector",
        "jefe_unidad",
        "admin",
        name="user_role",
        create_type=False,
    )
    inspection_status_enum = postgresql.ENUM(
        "incidencia",
        "avance",
        "control_calidad",
        "pendiente",
        name="inspection_status",
        create_type=False,
    )
    location_source_enum = postgresql.ENUM(
        "exif_gps",
        "browser_gps",
        "manual_map",
        "pk_only",
        "none",
        name="location_source",
        create_type=False,
    )
    reference_layer_type_enum = postgresql.ENUM(
        "geojson",
        "wms",
        name="reference_layer_type",
        create_type=False,
    )

    bind = op.get_bind()
    user_role_enum.create(bind, checkfirst=True)
    inspection_status_enum.create(bind, checkfirst=True)
    location_source_enum.create(bind, checkfirst=True)
    reference_layer_type_enum.create(bind, checkfirst=True)

    # 1. Tabla users
    op.create_table(
        "users",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("email", sa.String(length=255), nullable=False),
        sa.Column("full_name", sa.String(length=180), nullable=False),
        sa.Column("password_hash", sa.Text(), nullable=False),
        sa.Column("role", user_role_enum, nullable=False, server_default="inspector"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.UniqueConstraint("email", name="uq_users_email"),
    )
    op.create_index("ix_users_email", "users", ["email"], unique=True)

    # 2. Tabla projects
    op.create_table(
        "projects",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("code", sa.String(length=40), nullable=False),
        sa.Column("slug", sa.String(length=80), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("projected_srid", sa.Integer(), nullable=False, server_default="25830"),
        sa.Column(
            "default_center",
            geoalchemy2.Geometry(geometry_type="POINT", srid=4326, spatial_index=False),
            nullable=True,
        ),
        sa.Column("default_zoom", sa.SmallInteger(), nullable=False, server_default="14"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.UniqueConstraint("code", name="uq_projects_code"),
        sa.UniqueConstraint("slug", name="uq_projects_slug"),
    )

    # 3. Tabla fronts
    op.create_table(
        "fronts",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "project_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("code", sa.String(length=40), nullable=False),
        sa.Column("slug", sa.String(length=80), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.UniqueConstraint("project_id", "code", name="uq_fronts_project_code"),
        sa.UniqueConstraint("project_id", "slug", name="uq_fronts_project_slug"),
    )
    op.create_index("ix_fronts_project_id", "fronts", ["project_id"])

    # 4. Tabla inspections
    op.create_table(
        "inspections",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("short_code", sa.String(length=12), nullable=False),
        sa.Column("client_uuid", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "project_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("projects.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "front_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("fronts.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("pk_raw", sa.String(length=40), nullable=True),
        sa.Column("pk_meters", sa.Numeric(precision=10, scale=3), nullable=True),
        sa.Column("status", inspection_status_enum, nullable=False),
        sa.Column("note", sa.Text(), nullable=False, server_default=""),
        sa.Column("captured_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "synced_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "geom_wgs84",
            geoalchemy2.Geometry(geometry_type="POINT", srid=4326, spatial_index=False),
            nullable=True,
        ),
        sa.Column(
            "geom_utm",
            geoalchemy2.Geometry(geometry_type="POINT", srid=-1, spatial_index=False),
            nullable=True,
        ),
        sa.Column("lon_wgs84", sa.Double(), nullable=True),
        sa.Column("lat_wgs84", sa.Double(), nullable=True),
        sa.Column("x_utm", sa.Double(), nullable=True),
        sa.Column("y_utm", sa.Double(), nullable=True),
        sa.Column("altitude_m", sa.Double(), nullable=True),
        sa.Column("gps_accuracy_m", sa.Double(), nullable=True),
        sa.Column("location_source", location_source_enum, nullable=False, server_default="none"),
        sa.Column("photo_path", sa.String(length=512), nullable=False),
        sa.Column("thumb_path", sa.String(length=512), nullable=False),
        sa.Column("file_size_bytes", sa.BigInteger(), nullable=False),
        sa.Column("width_px", sa.Integer(), nullable=False),
        sa.Column("height_px", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.CHAR(length=64), nullable=False),
        sa.Column("exif_metadata", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("short_code", name="uq_inspections_short_code"),
        sa.UniqueConstraint("client_uuid", name="uq_inspections_client_uuid"),
    )

    # Índices explícitos de inspections
    op.create_index(
        "ix_inspections_geom_wgs84",
        "inspections",
        ["geom_wgs84"],
        postgresql_using="gist",
    )
    op.create_index(
        "ix_inspections_geom_utm",
        "inspections",
        ["geom_utm"],
        postgresql_using="gist",
    )
    op.create_index(
        "ix_inspections_project_front_status_captured",
        "inspections",
        ["project_id", "front_id", "status", sa.text("captured_at DESC")],
        postgresql_where=sa.text("deleted_at IS NULL"),
    )
    op.create_index(
        "ix_inspections_user_captured",
        "inspections",
        ["user_id", sa.text("captured_at DESC")],
    )
    op.create_index(
        "ix_inspections_project_pk_meters",
        "inspections",
        ["project_id", "pk_meters"],
    )
    op.execute(
        "CREATE INDEX ix_inspections_note_trgm ON inspections "
        "USING gin (note gin_trgm_ops)"
    )
    op.execute(
        "CREATE INDEX ix_inspections_pk_raw_trgm ON inspections "
        "USING gin (pk_raw gin_trgm_ops)"
    )

    # 5. Tabla reference_layers
    op.create_table(
        "reference_layers",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "project_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("layer_type", reference_layer_type_enum, nullable=False),
        sa.Column("source_url", sa.Text(), nullable=True),
        sa.Column("wms_layers", sa.String(length=255), nullable=True),
        sa.Column("geojson_payload", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column(
            "bbox_wgs84",
            geoalchemy2.Geometry(geometry_type="POLYGON", srid=4326, spatial_index=False),
            nullable=True,
        ),
        sa.Column(
            "style_config",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column("visible_default", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "created_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index("ix_reference_layers_project_id", "reference_layers", ["project_id"])
    op.create_index(
        "ix_reference_layers_bbox_wgs84",
        "reference_layers",
        ["bbox_wgs84"],
        postgresql_using="gist",
    )

    # 6. Tabla audit_logs
    op.create_table(
        "audit_logs",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("entity_type", sa.String(length=64), nullable=False),
        sa.Column("entity_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("action", sa.String(length=32), nullable=False),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "changes_json",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index(
        "ix_audit_logs_entity_created",
        "audit_logs",
        ["entity_type", "entity_id", sa.text("created_at DESC")],
    )


def downgrade() -> None:
    """Revierte las tablas, índices y enumeraciones del esquema inicial."""
    op.drop_index("ix_audit_logs_entity_created", table_name="audit_logs")
    op.drop_table("audit_logs")

    op.drop_index("ix_reference_layers_bbox_wgs84", table_name="reference_layers")
    op.drop_index("ix_reference_layers_project_id", table_name="reference_layers")
    op.drop_table("reference_layers")

    op.execute("DROP INDEX IF EXISTS ix_inspections_pk_raw_trgm")
    op.execute("DROP INDEX IF EXISTS ix_inspections_note_trgm")
    op.drop_index("ix_inspections_project_pk_meters", table_name="inspections")
    op.drop_index("ix_inspections_user_captured", table_name="inspections")
    op.drop_index("ix_inspections_project_front_status_captured", table_name="inspections")
    op.drop_index("ix_inspections_geom_utm", table_name="inspections")
    op.drop_index("ix_inspections_geom_wgs84", table_name="inspections")
    op.drop_table("inspections")

    op.drop_index("ix_fronts_project_id", table_name="fronts")
    op.drop_table("fronts")

    op.drop_table("projects")

    op.drop_index("ix_users_email", table_name="users")
    op.drop_table("users")

    bind = op.get_bind()
    for enum_name in (
        "reference_layer_type",
        "location_source",
        "inspection_status",
        "user_role",
    ):
        postgresql.ENUM(name=enum_name).drop(bind, checkfirst=True)
