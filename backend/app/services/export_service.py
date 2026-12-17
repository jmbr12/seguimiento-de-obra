"""Servicios de exportación cartográfica (GeoJSON RFC 7946) y tabular (CSV UTF-8 BOM)."""

from __future__ import annotations

import csv
import io
from collections.abc import Sequence
from typing import Any

from app.core.config import get_settings
from app.db.models import Inspection

CSV_HEADERS: list[str] = [
    "id",
    "codigo_corto",
    "proyecto_codigo",
    "proyecto_nombre",
    "frente_codigo",
    "frente_nombre",
    "inspector_nombre",
    "pk_texto",
    "pk_m",
    "estado",
    "nota",
    "fecha_captura_utc",
    "fecha_sincronizacion_utc",
    "origen_ubicacion",
    "lon_wgs84_deg",
    "lat_wgs84_deg",
    "srid_proyectado",
    "x_etrs89_utm30n_m",
    "y_etrs89_utm30n_m",
    "altitud_m",
    "precision_gps_m",
    "ruta_foto",
    "tamano_bytes",
    "ancho_px",
    "alto_px",
    "sha256",
]


def _format_float(value: float | None, decimals: int) -> str:
    if value is None:
        return ""
    return f"{value:.{decimals}f}"


def build_inspection_geojson_feature(
    inspection: Inspection,
    include_extended: bool = False,
) -> dict[str, Any]:
    """Construye un `Feature` GeoJSON a partir de una instancia `Inspection`."""
    api_prefix = get_settings().API_V1_PREFIX.rstrip("/")
    projected_srid = inspection.project.projected_srid if inspection.project else 25830
    front_name = inspection.front.name if inspection.front else ""
    front_code = inspection.front.code if inspection.front else ""
    inspector_name = inspection.user.full_name if inspection.user else ""

    geometry: dict[str, Any] | None = None
    if inspection.lon_wgs84 is not None and inspection.lat_wgs84 is not None:
        geometry = {
            "type": "Point",
            "coordinates": [round(inspection.lon_wgs84, 7), round(inspection.lat_wgs84, 7)],
        }

    properties: dict[str, Any] = {
        "id": str(inspection.id),
        "short_code": inspection.short_code,
        "project_id": str(inspection.project_id),
        "front_id": str(inspection.front_id),
        "front_name": front_name,
        "front_code": front_code,
        "user_id": str(inspection.user_id),
        "inspector_name": inspector_name,
        "pk_raw": inspection.pk_raw,
        "pk_meters": float(inspection.pk_meters) if inspection.pk_meters is not None else None,
        "status": inspection.status.value,
        "note": inspection.note,
        "captured_at": inspection.captured_at.isoformat(),
        "lon_wgs84": round(inspection.lon_wgs84, 7) if inspection.lon_wgs84 is not None else None,
        "lat_wgs84": round(inspection.lat_wgs84, 7) if inspection.lat_wgs84 is not None else None,
        "x_utm": round(inspection.x_utm, 3) if inspection.x_utm is not None else None,
        "y_utm": round(inspection.y_utm, 3) if inspection.y_utm is not None else None,
        "projected_srid": projected_srid,
        "location_source": inspection.location_source.value,
        "thumb_url": f"{api_prefix}/inspections/{inspection.id}/thumb",
        "photo_url": f"{api_prefix}/inspections/{inspection.id}/photo",
    }

    if include_extended:
        properties.update(
            {
                "project_code": inspection.project.code if inspection.project else "",
                "project_name": inspection.project.name if inspection.project else "",
                "altitude_m": inspection.altitude_m,
                "gps_accuracy_m": inspection.gps_accuracy_m,
                "synced_at": inspection.synced_at.isoformat(),
                "photo_path": inspection.photo_path,
                "file_size_bytes": inspection.file_size_bytes,
                "width_px": inspection.width_px,
                "height_px": inspection.height_px,
                "sha256": inspection.sha256,
            }
        )

    return {
        "type": "Feature",
        "id": str(inspection.id),
        "geometry": geometry,
        "properties": properties,
    }


def build_geojson_feature_collection(
    inspections: Sequence[Inspection],
    include_unlocated: bool = False,
    include_extended: bool = False,
    total_matching: int | None = None,
) -> dict[str, Any]:
    """Genera un `FeatureCollection` GeoJSON compatible con MapLibre GL JS y QGIS."""
    features: list[dict[str, Any]] = []
    georeferenced_count = 0

    for item in inspections:
        has_coords = item.lon_wgs84 is not None and item.lat_wgs84 is not None
        if has_coords:
            georeferenced_count += 1
        if has_coords or include_unlocated:
            features.append(
                build_inspection_geojson_feature(item, include_extended=include_extended)
            )

    total = total_matching if total_matching is not None else len(inspections)
    return {
        "type": "FeatureCollection",
        "features": features,
        "metadata": {
            "total": total,
            "georeferenced": georeferenced_count,
            "unlocated": max(0, total - georeferenced_count),
        },
    }


def build_csv_export(inspections: Sequence[Inspection]) -> bytes:
    """Genera un archivo CSV UTF-8 con BOM y delimitador `;` con unidades explícitas."""
    text_stream = io.StringIO(newline="")
    writer = csv.writer(text_stream, delimiter=";", quoting=csv.QUOTE_MINIMAL)
    writer.writerow(CSV_HEADERS)

    for item in inspections:
        projected_srid = item.project.projected_srid if item.project else 25830
        writer.writerow(
            [
                str(item.id),
                item.short_code,
                item.project.code if item.project else "",
                item.project.name if item.project else "",
                item.front.code if item.front else "",
                item.front.name if item.front else "",
                item.user.full_name if item.user else "",
                item.pk_raw or "",
                f"{item.pk_meters:.3f}" if item.pk_meters is not None else "",
                item.status.value,
                item.note,
                item.captured_at.isoformat(),
                item.synced_at.isoformat(),
                item.location_source.value,
                _format_float(item.lon_wgs84, 7),
                _format_float(item.lat_wgs84, 7),
                str(projected_srid),
                _format_float(item.x_utm, 3),
                _format_float(item.y_utm, 3),
                _format_float(item.altitude_m, 2),
                _format_float(item.gps_accuracy_m, 2),
                item.photo_path,
                str(item.file_size_bytes),
                str(item.width_px),
                str(item.height_px),
                item.sha256,
            ]
        )

    return text_stream.getvalue().encode("utf-8-sig")
