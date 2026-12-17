"""Endpoints de inspecciones de campo: captura multipart idempotente, consultas, GeoJSON y media."""

from __future__ import annotations

import json
import secrets
import uuid
from datetime import UTC, date, datetime, time
from pathlib import PurePosixPath
from typing import Any

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Response,
    UploadFile,
    status,
)
from fastapi.responses import FileResponse
from pydantic import ValidationError
from sqlalchemy import Select, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.api.deps import get_current_user, get_storage, require_manager
from app.core.config import get_settings
from app.db.models import (
    Front,
    Inspection,
    InspectionStatus,
    LocationSource,
    Project,
    User,
    UserRole,
    utcnow,
)
from app.db.session import get_db
from app.schemas.inspection import (
    InspectionCreateMetadata,
    InspectionListResponse,
    InspectionRead,
    InspectionUpdate,
)
from app.services.audit_service import record_audit_log
from app.services.export_service import build_geojson_feature_collection
from app.services.geo_service import (
    GeoValidationError,
    haversine_distance_m,
    make_point_geom,
    parse_pk,
    validate_wgs84,
    wgs84_to_projected,
)
from app.services.image_service import ImageProcessingError, process_uploaded_image
from app.services.storage_service import (
    StorageBackend,
    StorageError,
    build_inspection_media_paths,
)

router = APIRouter(prefix="/inspections", tags=["Inspecciones"])

_SHORT_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"


def _generate_short_code(db: Session) -> str:
    """Genera un código corto legible único (p. ej. `OB-7K4M9P`)."""
    for _ in range(10):
        suffix = "".join(secrets.choice(_SHORT_CODE_ALPHABET) for _ in range(6))
        candidate = f"OB-{suffix}"
        exists = db.scalar(select(Inspection.id).where(Inspection.short_code == candidate))
        if exists is None:
            return candidate
    return f"OB-{secrets.token_hex(4).upper()}"[:12]


def _parse_bbox(bbox: str) -> tuple[float, float, float, float]:
    """Parsea y valida `bbox=minLon,minLat,maxLon,maxLat` en WGS84."""
    parts = [p.strip() for p in bbox.split(",")]
    if len(parts) != 4:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="El parámetro 'bbox' debe tener formato 'minLon,minLat,maxLon,maxLat'.",
        )
    try:
        min_lon, min_lat, max_lon, max_lat = (float(p) for p in parts)
        validate_wgs84(min_lon, min_lat)
        validate_wgs84(max_lon, max_lat)
    except (ValueError, GeoValidationError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Parámetro 'bbox' inválido: {exc}",
        ) from exc

    if min_lon > max_lon or min_lat > max_lat:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="En 'bbox', los mínimos no pueden superar a los máximos.",
        )
    return min_lon, min_lat, max_lon, max_lat


def parse_filter_datetime(value: str | None, *, end_of_day: bool = False) -> datetime | None:
    """Parsea filtros `date_from`/`date_to` en formato ISO-8601 completo o fecha `YYYY-MM-DD`."""
    if value is None or not value.strip():
        return None
    raw = value.strip()
    if len(raw) == 10 and raw[4] == "-" and raw[7] == "-":
        try:
            parsed_date = date.fromisoformat(raw)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Fecha inválida '{raw}'. Use formato YYYY-MM-DD o ISO-8601.",
            ) from exc
        boundary = time.max if end_of_day else time.min
        return datetime.combine(parsed_date, boundary, tzinfo=UTC)
    try:
        parsed_dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Fecha/hora inválida '{raw}'. Use formato ISO-8601.",
        ) from exc
    return parsed_dt if parsed_dt.tzinfo is not None else parsed_dt.replace(tzinfo=UTC)


def apply_inspection_filters(
    stmt: Select[Any],
    db: Session,
    *,
    project_id: uuid.UUID | None = None,
    front_id: uuid.UUID | None = None,
    inspection_status: InspectionStatus | None = None,
    user_id: uuid.UUID | None = None,
    date_from: str | datetime | None = None,
    date_to: str | datetime | None = None,
    q: str | None = None,
    bbox: str | None = None,
) -> Select[Any]:
    """Aplica el conjunto común de filtros sobre inspecciones activas (`deleted_at IS NULL`)."""
    stmt = stmt.where(Inspection.deleted_at.is_(None))

    if project_id is not None:
        stmt = stmt.where(Inspection.project_id == project_id)
    if front_id is not None:
        stmt = stmt.where(Inspection.front_id == front_id)
    if inspection_status is not None:
        stmt = stmt.where(Inspection.status == inspection_status)
    if user_id is not None:
        stmt = stmt.where(Inspection.user_id == user_id)

    dt_from = (
        parse_filter_datetime(date_from, end_of_day=False)
        if isinstance(date_from, str)
        else date_from
    )
    dt_to = (
        parse_filter_datetime(date_to, end_of_day=True)
        if isinstance(date_to, str)
        else date_to
    )
    if dt_from is not None:
        stmt = stmt.where(Inspection.captured_at >= dt_from)
    if dt_to is not None:
        stmt = stmt.where(Inspection.captured_at <= dt_to)
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                Inspection.note.ilike(pattern),
                Inspection.pk_raw.ilike(pattern),
                Inspection.short_code.ilike(pattern),
            )
        )
    if bbox and bbox.strip():
        min_lon, min_lat, max_lon, max_lat = _parse_bbox(bbox.strip())
        is_pg = db.bind is not None and db.bind.dialect.name == "postgresql"
        if is_pg:
            envelope = func.ST_MakeEnvelope(min_lon, min_lat, max_lon, max_lat, 4326)
            stmt = stmt.where(
                Inspection.geom_wgs84.is_not(None),
                func.ST_Intersects(Inspection.geom_wgs84, envelope),
            )
        else:
            stmt = stmt.where(
                Inspection.lon_wgs84.is_not(None),
                Inspection.lat_wgs84.is_not(None),
                Inspection.lon_wgs84 >= min_lon,
                Inspection.lon_wgs84 <= max_lon,
                Inspection.lat_wgs84 >= min_lat,
                Inspection.lat_wgs84 <= max_lat,
            )

    return stmt


def _load_inspection_with_relations(db: Session, inspection_id: uuid.UUID) -> Inspection | None:
    """Recupera una inspección activa cargando proyecto, frente y usuario."""
    stmt = (
        select(Inspection)
        .options(
            joinedload(Inspection.project),
            joinedload(Inspection.front),
            joinedload(Inspection.user),
        )
        .where(Inspection.id == inspection_id, Inspection.deleted_at.is_(None))
    )
    return db.scalar(stmt)


def _load_inspection_by_client_uuid(db: Session, client_uuid: uuid.UUID) -> Inspection | None:
    """Busca una inspección existente por su clave de idempotencia `client_uuid`."""
    stmt = (
        select(Inspection)
        .options(
            joinedload(Inspection.project),
            joinedload(Inspection.front),
            joinedload(Inspection.user),
        )
        .where(Inspection.client_uuid == client_uuid)
    )
    return db.scalar(stmt)


@router.post("", response_model=InspectionRead, status_code=status.HTTP_201_CREATED)
async def create_inspection(
    response: Response,
    photo: UploadFile = File(...),
    metadata: str = Form(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    storage: StorageBackend = Depends(get_storage),
) -> InspectionRead:
    """Registra una nueva inspección fotográfica con idempotencia por `client_uuid`.

    Si `client_uuid` ya existe en base de datos, devuelve `200 OK` con el registro
    preexistente sin duplicar fila ni archivos de imagen.
    """
    try:
        raw_meta = json.loads(metadata)
        meta = InspectionCreateMetadata.model_validate(raw_meta)
    except json.JSONDecodeError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"El campo 'metadata' no contiene JSON válido: {exc.msg}.",
        ) from exc
    except ValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=exc.errors(),
        ) from exc

    # 1. Comprobación estricta de idempotencia por client_uuid
    existing = _load_inspection_by_client_uuid(db, meta.client_uuid)
    if existing is not None:
        if (
            existing.user_id != current_user.id
            and current_user.role == UserRole.INSPECTOR
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="El identificador de captura 'client_uuid' ya pertenece a otro usuario.",
            )
        response.status_code = status.HTTP_200_OK
        return InspectionRead.from_orm_inspection(existing)

    # 2. Validar proyecto y frente
    project = db.get(Project, meta.project_id)
    if project is None or not project.is_active:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Proyecto no encontrado o inactivo.",
        )

    front = db.scalar(
        select(Front).where(Front.id == meta.front_id, Front.project_id == project.id)
    )
    if front is None or not front.is_active:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Frente no encontrado o inactivo para el proyecto seleccionado.",
        )

    # 3. Validar y procesar imagen (EXIF, rotación automática, miniatura WebP, SHA-256)
    raw_bytes = await photo.read()
    try:
        processed = process_uploaded_image(raw_bytes)
    except ImageProcessingError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    # 4. Combinar metadatos EXIF cliente + servidor y resolver coordenadas con prioridad verificada
    combined_exif: dict[str, Any] = {}
    if meta.client_exif:
        combined_exif["client_exif"] = meta.client_exif
    combined_exif.update(processed.exif_metadata)

    lon_final: float | None = meta.lon_wgs84
    lat_final: float | None = meta.lat_wgs84
    altitude_final: float | None = (
        meta.altitude_m if meta.altitude_m is not None else processed.exif_altitude_m
    )
    location_source_final: LocationSource = meta.location_source

    if lon_final is not None and lat_final is not None:
        # Si la imagen también trae EXIF GPS, verificamos coherencia espacial
        if processed.exif_lon is not None and processed.exif_lat is not None:
            delta_m = haversine_distance_m(
                lon_final, lat_final, processed.exif_lon, processed.exif_lat
            )
            combined_exif["gps_coherence_delta_m"] = round(delta_m, 2)
            # Si el origen declarado es EXIF, el EXIF verificado en servidor manda
            if location_source_final == LocationSource.EXIF_GPS:
                lon_final = processed.exif_lon
                lat_final = processed.exif_lat
        elif location_source_final in {LocationSource.NONE, LocationSource.PK_ONLY}:
            location_source_final = LocationSource.BROWSER_GPS
    elif processed.exif_lon is not None and processed.exif_lat is not None:
        lon_final = processed.exif_lon
        lat_final = processed.exif_lat
        location_source_final = LocationSource.EXIF_GPS
    else:
        if meta.pk_raw and meta.pk_raw.strip():
            location_source_final = LocationSource.PK_ONLY
        else:
            location_source_final = LocationSource.NONE

    is_pg = db.bind is not None and db.bind.dialect.name == "postgresql"
    x_utm: float | None = None
    y_utm: float | None = None
    geom_wgs84 = None
    geom_utm = None

    if lon_final is not None and lat_final is not None:
        try:
            lon_final, lat_final = validate_wgs84(lon_final, lat_final)
            x_utm, y_utm = wgs84_to_projected(
                lon_final, lat_final, projected_srid=project.projected_srid
            )
        except GeoValidationError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=str(exc),
            ) from exc

        geom_wgs84 = make_point_geom(lon_final, lat_final, srid=4326, use_wkt_element=is_pg)
        geom_utm = make_point_geom(
            x_utm, y_utm, srid=project.projected_srid, use_wkt_element=is_pg
        )

    # 5. Parseo de PK y generación de rutas de almacenamiento
    pk_clean = meta.pk_raw.strip() if meta.pk_raw and meta.pk_raw.strip() else None
    pk_meters = parse_pk(pk_clean)
    short_code = _generate_short_code(db)

    photo_rel, thumb_rel = build_inspection_media_paths(
        project_slug=project.slug,
        front_slug=front.slug,
        front_code=front.code,
        captured_at=meta.captured_at,
        pk_raw=pk_clean,
        short_code=short_code,
    )

    saved_photo_rel = storage.save_bytes(photo_rel, processed.photo_bytes)
    try:
        saved_thumb_rel = storage.save_bytes(thumb_rel, processed.thumb_bytes)
    except Exception:
        storage.delete(saved_photo_rel)
        raise

    inspection = Inspection(
        short_code=short_code,
        client_uuid=meta.client_uuid,
        project_id=project.id,
        front_id=front.id,
        user_id=current_user.id,
        pk_raw=pk_clean,
        pk_meters=pk_meters,
        status=meta.status,
        note=meta.note.strip(),
        captured_at=meta.captured_at,
        synced_at=utcnow(),
        geom_wgs84=geom_wgs84,
        geom_utm=geom_utm,
        lon_wgs84=lon_final,
        lat_wgs84=lat_final,
        x_utm=x_utm,
        y_utm=y_utm,
        altitude_m=altitude_final,
        gps_accuracy_m=meta.gps_accuracy_m,
        location_source=location_source_final,
        photo_path=saved_photo_rel,
        thumb_path=saved_thumb_rel,
        file_size_bytes=processed.file_size_bytes,
        width_px=processed.width_px,
        height_px=processed.height_px,
        sha256=processed.sha256,
        exif_metadata=combined_exif or None,
    )

    db.add(inspection)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        storage.delete(saved_photo_rel)
        storage.delete(saved_thumb_rel)
        # Reintento concurrente con mismo client_uuid
        concurrent_existing = _load_inspection_by_client_uuid(db, meta.client_uuid)
        if concurrent_existing is not None:
            if (
                concurrent_existing.user_id != current_user.id
                and current_user.role == UserRole.INSPECTOR
            ):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="El identificador de captura 'client_uuid' ya pertenece a otro usuario.",
                )
            response.status_code = status.HTTP_200_OK
            return InspectionRead.from_orm_inspection(concurrent_existing)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Conflicto de integridad al guardar la inspección.",
        )
    except Exception:
        db.rollback()
        storage.delete(saved_photo_rel)
        storage.delete(saved_thumb_rel)
        raise

    loaded = _load_inspection_with_relations(db, inspection.id)
    assert loaded is not None
    return InspectionRead.from_orm_inspection(loaded)


@router.get("", response_model=InspectionListResponse)
def list_inspections(
    project_id: uuid.UUID | None = Query(default=None),
    front_id: uuid.UUID | None = Query(default=None),
    inspection_status: InspectionStatus | None = Query(default=None, alias="status"),
    user_id: uuid.UUID | None = Query(default=None),
    date_from: str | None = Query(default=None),
    date_to: str | None = Query(default=None),
    q: str | None = Query(default=None),
    bbox: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
) -> InspectionListResponse:
    """Lista inspecciones activas con filtros combinados y paginación."""
    count_stmt = apply_inspection_filters(
        select(func.count(Inspection.id)),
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
    total = int(db.scalar(count_stmt) or 0)

    items_stmt = (
        apply_inspection_filters(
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
        )
        .order_by(Inspection.captured_at.desc(), Inspection.created_at.desc())
        .limit(limit)
        .offset(offset)
    )

    rows = db.scalars(items_stmt).all()
    return InspectionListResponse(
        items=[InspectionRead.from_orm_inspection(row) for row in rows],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/geojson")
def list_inspections_geojson(
    project_id: uuid.UUID | None = Query(default=None),
    front_id: uuid.UUID | None = Query(default=None),
    inspection_status: InspectionStatus | None = Query(default=None, alias="status"),
    user_id: uuid.UUID | None = Query(default=None),
    date_from: str | None = Query(default=None),
    date_to: str | None = Query(default=None),
    q: str | None = Query(default=None),
    bbox: str | None = Query(default=None),
    include_unlocated: bool = Query(default=False),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
) -> dict[str, Any]:
    """Devuelve `FeatureCollection` GeoJSON optimizado para el visor MapLibre GL JS."""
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

    rows = db.scalars(stmt).all()
    return build_geojson_feature_collection(
        rows,
        include_unlocated=include_unlocated,
        include_extended=False,
        total_matching=len(rows),
    )


@router.get("/{inspection_id}", response_model=InspectionRead)
def get_inspection(
    inspection_id: uuid.UUID,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
) -> InspectionRead:
    """Devuelve el detalle completo de una inspección activa."""
    inspection = _load_inspection_with_relations(db, inspection_id)
    if inspection is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Inspección no encontrada.",
        )
    return InspectionRead.from_orm_inspection(inspection)


@router.patch("/{inspection_id}", response_model=InspectionRead)
def update_inspection(
    inspection_id: uuid.UUID,
    payload: InspectionUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> InspectionRead:
    """Actualiza estado, nota, frente, PK o ubicación recalculando geometrías y registrando auditoría."""
    inspection = _load_inspection_with_relations(db, inspection_id)
    if inspection is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Inspección no encontrada.",
        )

    if (
        current_user.role == UserRole.INSPECTOR
        and inspection.user_id != current_user.id
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo puede editar sus propias inspecciones o contar con perfil jefe_unidad/admin.",
        )

    changes: dict[str, Any] = {}
    fields_set = payload.model_fields_set

    if "front_id" in fields_set and payload.front_id is not None and payload.front_id != inspection.front_id:
        new_front = db.scalar(
            select(Front).where(
                Front.id == payload.front_id,
                Front.project_id == inspection.project_id,
            )
        )
        if new_front is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="El frente especificado no pertenece al proyecto de la inspección.",
            )
        changes["front_id"] = {"before": inspection.front_id, "after": new_front.id}
        inspection.front_id = new_front.id

    if "status" in fields_set and payload.status is not None and payload.status != inspection.status:
        changes["status"] = {"before": inspection.status.value, "after": payload.status.value}
        inspection.status = payload.status

    if "note" in fields_set and payload.note is not None:
        clean_note = payload.note.strip()
        if clean_note != inspection.note:
            changes["note"] = {"before": inspection.note, "after": clean_note}
            inspection.note = clean_note

    if "pk_raw" in fields_set:
        clean_pk = payload.pk_raw.strip() if payload.pk_raw and payload.pk_raw.strip() else None
        if clean_pk != inspection.pk_raw:
            new_pk_meters = parse_pk(clean_pk)
            changes["pk_raw"] = {"before": inspection.pk_raw, "after": clean_pk}
            changes["pk_meters"] = {"before": inspection.pk_meters, "after": new_pk_meters}
            inspection.pk_raw = clean_pk
            inspection.pk_meters = new_pk_meters

    if "altitude_m" in fields_set and payload.altitude_m != inspection.altitude_m:
        changes["altitude_m"] = {"before": inspection.altitude_m, "after": payload.altitude_m}
        inspection.altitude_m = payload.altitude_m

    if "gps_accuracy_m" in fields_set and payload.gps_accuracy_m != inspection.gps_accuracy_m:
        changes["gps_accuracy_m"] = {
            "before": inspection.gps_accuracy_m,
            "after": payload.gps_accuracy_m,
        }
        inspection.gps_accuracy_m = payload.gps_accuracy_m

    if (
        "lon_wgs84" in fields_set
        and "lat_wgs84" in fields_set
        and payload.lon_wgs84 is not None
        and payload.lat_wgs84 is not None
    ):
        projected_srid = inspection.project.projected_srid if inspection.project else 25830
        try:
            new_lon, new_lat = validate_wgs84(payload.lon_wgs84, payload.lat_wgs84)
            new_x, new_y = wgs84_to_projected(
                new_lon, new_lat, projected_srid=projected_srid
            )
        except GeoValidationError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=str(exc),
            ) from exc

        is_pg = db.bind is not None and db.bind.dialect.name == "postgresql"
        changes["coordinates"] = {
            "before": {
                "lon_wgs84": inspection.lon_wgs84,
                "lat_wgs84": inspection.lat_wgs84,
                "x_utm": inspection.x_utm,
                "y_utm": inspection.y_utm,
            },
            "after": {
                "lon_wgs84": new_lon,
                "lat_wgs84": new_lat,
                "x_utm": new_x,
                "y_utm": new_y,
            },
        }
        inspection.lon_wgs84 = new_lon
        inspection.lat_wgs84 = new_lat
        inspection.x_utm = new_x
        inspection.y_utm = new_y
        inspection.geom_wgs84 = make_point_geom(
            new_lon, new_lat, srid=4326, use_wkt_element=is_pg
        )
        inspection.geom_utm = make_point_geom(
            new_x, new_y, srid=projected_srid, use_wkt_element=is_pg
        )
        if "location_source" not in fields_set or payload.location_source is None:
            if inspection.location_source != LocationSource.MANUAL_MAP:
                changes["location_source"] = {
                    "before": inspection.location_source.value,
                    "after": LocationSource.MANUAL_MAP.value,
                }
                inspection.location_source = LocationSource.MANUAL_MAP

    if (
        "location_source" in fields_set
        and payload.location_source is not None
        and payload.location_source != inspection.location_source
    ):
        changes["location_source"] = {
            "before": inspection.location_source.value,
            "after": payload.location_source.value,
        }
        inspection.location_source = payload.location_source

    if changes:
        record_audit_log(
            db=db,
            entity_type="inspection",
            entity_id=inspection.id,
            action="update",
            user_id=current_user.id,
            changes=changes,
        )
        db.commit()

    refreshed = _load_inspection_with_relations(db, inspection.id)
    assert refreshed is not None
    return InspectionRead.from_orm_inspection(refreshed)


@router.delete("/{inspection_id}", status_code=status.HTTP_204_NO_CONTENT)
def soft_delete_inspection(
    inspection_id: uuid.UUID,
    db: Session = Depends(get_db),
    manager_user: User = Depends(require_manager),
) -> Response:
    """Ejecuta borrado lógico (`deleted_at`) de una inspección y registra auditoría."""
    inspection = _load_inspection_with_relations(db, inspection_id)
    if inspection is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Inspección no encontrada.",
        )

    deleted_ts = utcnow()
    inspection.deleted_at = deleted_ts
    record_audit_log(
        db=db,
        entity_type="inspection",
        entity_id=inspection.id,
        action="soft_delete",
        user_id=manager_user.id,
        changes={"deleted_at": deleted_ts, "short_code": inspection.short_code},
    )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


def _serve_media_file(
    relative_path: str,
    media_type: str,
    storage: StorageBackend,
) -> Response:
    """Sirve una imagen autenticada mediante `X-Accel-Redirect` (Nginx) o `FileResponse`."""
    settings = get_settings()
    clean_rel = relative_path.lstrip("/")
    filename = PurePosixPath(clean_rel).name

    # Validar anti-traversal y existencia real del recurso antes de responder o delegar a Nginx
    try:
        local_path = storage.resolve_local_path(clean_rel)
        resource_exists = (
            local_path.is_file() if local_path is not None else storage.exists(clean_rel)
        )
    except StorageError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    if not resource_exists:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Archivo multimedia no disponible en el servidor.",
        )

    if settings.USE_X_ACCEL_REDIRECT:
        internal_prefix = settings.X_ACCEL_INTERNAL_PREFIX.rstrip("/")
        # Nginx aplica Cache-Control en `location /internal-media/` para evitar cabeceras duplicadas
        return Response(
            content=b"",
            media_type=media_type,
            headers={
                "X-Accel-Redirect": f"{internal_prefix}/{clean_rel}",
                "Content-Disposition": f'inline; filename="{filename}"',
            },
        )

    assert local_path is not None
    return FileResponse(
        path=local_path,
        media_type=media_type,
        filename=filename,
        headers={"Cache-Control": "private, max-age=3600"},
    )


@router.get("/{inspection_id}/photo")
def get_inspection_photo(
    inspection_id: uuid.UUID,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    storage: StorageBackend = Depends(get_storage),
) -> Response:
    """Devuelve la fotografía principal autenticada de una inspección."""
    inspection = _load_inspection_with_relations(db, inspection_id)
    if inspection is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Inspección no encontrada.",
        )
    return _serve_media_file(inspection.photo_path, "image/jpeg", storage)


@router.get("/{inspection_id}/thumb")
def get_inspection_thumb(
    inspection_id: uuid.UUID,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    storage: StorageBackend = Depends(get_storage),
) -> Response:
    """Devuelve la miniatura WebP autenticada de una inspección."""
    inspection = _load_inspection_with_relations(db, inspection_id)
    if inspection is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Inspección no encontrada.",
        )
    return _serve_media_file(inspection.thumb_path, "image/webp", storage)
