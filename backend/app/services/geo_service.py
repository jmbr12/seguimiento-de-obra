"""Servicios geoespaciales: transformación CRS, parseo de PK y utilidades geométricas."""

from __future__ import annotations

import math
import re
import unicodedata
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from functools import lru_cache
from typing import Any

from geoalchemy2.elements import WKBElement, WKTElement
from geoalchemy2.shape import to_shape
from pyproj import Transformer
from shapely import wkt as shapely_wkt

EARTH_RADIUS_M = 6_371_000.0

# Patrones admitidos para Punto Kilométrico (ej.: "12+450", "PK 12+450.5", "P.K. 0+080,25")
_PK_PLUS_RE = re.compile(
    r"^(?:P\.?\s*K\.?\s*)?(?P<sign>[+-])?\s*(?P<km>\d+)\s*\+\s*(?P<m>\d+(?:[.,]\d+)?)\s*(?:m)?$",
    re.IGNORECASE,
)
_PK_PLAIN_METERS_RE = re.compile(
    r"^(?:P\.?\s*K\.?\s*)?(?P<meters>[+-]?\d+(?:[.,]\d+)?)\s*(?:m)?$",
    re.IGNORECASE,
)
_VALID_GEOJSON_GEOMETRY_TYPES = {
    "Point",
    "MultiPoint",
    "LineString",
    "MultiLineString",
    "Polygon",
    "MultiPolygon",
    "GeometryCollection",
}


class GeoValidationError(ValueError):
    """Error de validación en coordenadas geográficas, CRS o geometrías."""


@lru_cache(maxsize=64)
def get_transformer(src_srid: int, dst_srid: int) -> Transformer:
    """Obtiene y cachea un transformador pyproj con orden siempre `(X/lon, Y/lat)`."""
    return Transformer.from_crs(
        f"EPSG:{src_srid}",
        f"EPSG:{dst_srid}",
        always_xy=True,
    )


def validate_wgs84(lon: float, lat: float) -> tuple[float, float]:
    """Valida que longitud (`[-180, 180] °`) y latitud (`[-90, 90] °`) sean finitas y válidas."""
    if not (math.isfinite(lon) and math.isfinite(lat)):
        raise GeoValidationError("Las coordenadas WGS84 deben ser números finitos.")
    if not (-180.0 <= lon <= 180.0):
        raise GeoValidationError(
            f"Longitud WGS84 fuera de rango [-180, 180] °: {lon}."
        )
    if not (-90.0 <= lat <= 90.0):
        raise GeoValidationError(
            f"Latitud WGS84 fuera de rango [-90, 90] °: {lat}."
        )
    return float(lon), float(lat)


def wgs84_to_projected(
    lon: float,
    lat: float,
    projected_srid: int = 25830,
) -> tuple[float, float]:
    """Transforma coordenadas geográficas WGS84 (`EPSG:4326`, °) a proyectadas (`m`).

    Por defecto utiliza `EPSG:25830` (ETRS89 / UTM zona 30N).
    """
    lon_val, lat_val = validate_wgs84(lon, lat)
    transformer = get_transformer(4326, projected_srid)
    x_m, y_m = transformer.transform(lon_val, lat_val)
    if not (math.isfinite(x_m) and math.isfinite(y_m)):
        raise GeoValidationError(
            f"No fue posible proyectar ({lon_val}, {lat_val}) a EPSG:{projected_srid}."
        )
    return float(x_m), float(y_m)


def projected_to_wgs84(
    x_m: float,
    y_m: float,
    projected_srid: int = 25830,
) -> tuple[float, float]:
    """Transforma coordenadas proyectadas (`m`, p. ej. `EPSG:25830`) a WGS84 (`°`)."""
    if not (math.isfinite(x_m) and math.isfinite(y_m)):
        raise GeoValidationError("Las coordenadas proyectadas deben ser números finitos.")
    transformer = get_transformer(projected_srid, 4326)
    lon, lat = transformer.transform(x_m, y_m)
    return validate_wgs84(float(lon), float(lat))


def haversine_distance_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    """Calcula distancia geodésica aproximada (Haversine) en metros (`m`) entre dos puntos WGS84."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = (
        math.sin(dphi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
    return EARTH_RADIUS_M * c


def parse_pk(pk_raw: str | None) -> Decimal | None:
    """Parsea un Punto Kilométrico a metros (`Decimal` con precisión milimétrica `0.001 m`).

    Ejemplos:
        - `"12+450"` -> `Decimal('12450.000')`
        - `"PK 12+450.5"` -> `Decimal('12450.500')`
        - `"0+080"` -> `Decimal('80.000')`
        - `"Estribo Norte"` -> `None`
    """
    if pk_raw is None:
        return None
    cleaned = pk_raw.strip()
    if not cleaned:
        return None

    match_plus = _PK_PLUS_RE.match(cleaned)
    if match_plus:
        sign = -1 if match_plus.group("sign") == "-" else 1
        km_str = match_plus.group("km")
        m_str = match_plus.group("m").replace(",", ".")
        try:
            total_m = Decimal(km_str) * Decimal("1000") + Decimal(m_str)
            if sign < 0:
                total_m = -total_m
            return total_m.quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)
        except InvalidOperation:
            return None

    match_plain = _PK_PLAIN_METERS_RE.match(cleaned)
    if match_plain:
        meters_str = match_plain.group("meters").replace(",", ".")
        try:
            return Decimal(meters_str).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)
        except InvalidOperation:
            return None

    return None


def sanitize_filename_segment(
    text: str | None,
    fallback: str = "SINPK",
    max_length: int = 32,
) -> str:
    """Normaliza un texto libre para uso seguro en rutas y nombres de archivo."""
    if not text or not text.strip():
        return fallback

    normalized = unicodedata.normalize("NFKD", text.strip())
    ascii_text = normalized.encode("ascii", "ignore").decode("ascii")
    # Reemplazar '+' de PK por '-' y caracteres no permitidos por '_'
    ascii_text = ascii_text.replace("+", "-")
    ascii_text = re.sub(r"[^A-Za-z0-9_-]+", "_", ascii_text)
    ascii_text = re.sub(r"_+", "_", ascii_text).strip("_-")

    if not ascii_text:
        return fallback
    return ascii_text[:max_length]


def slugify_code(text: str, max_length: int = 80) -> str:
    """Genera un slug URL/ruta en minúsculas separado por guiones."""
    normalized = unicodedata.normalize("NFKD", text.strip().lower())
    ascii_text = normalized.encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_text).strip("-")
    return (slug or "elemento")[:max_length]


def make_point_geom(
    x: float,
    y: float,
    srid: int = 4326,
    use_wkt_element: bool = True,
) -> WKTElement | str:
    """Construye una geometría POINT compatible con PostGIS o almacenamiento WKT en SQLite."""
    wkt_body = f"POINT({x} {y})"
    if use_wkt_element:
        return WKTElement(wkt_body, srid=srid)
    return f"SRID={srid};{wkt_body}"


def make_polygon_bbox_geom(
    min_lon: float,
    min_lat: float,
    max_lon: float,
    max_lat: float,
    use_wkt_element: bool = True,
) -> WKTElement | str:
    """Construye un polígono envolvente en EPSG:4326 para la columna `bbox_wgs84`."""
    validate_wgs84(min_lon, min_lat)
    validate_wgs84(max_lon, max_lat)
    wkt_body = (
        f"POLYGON(({min_lon} {min_lat}, {max_lon} {min_lat}, "
        f"{max_lon} {max_lat}, {min_lon} {max_lat}, {min_lon} {min_lat}))"
    )
    if use_wkt_element:
        return WKTElement(wkt_body, srid=4326)
    return f"SRID=4326;{wkt_body}"


def extract_point_coords(geom: Any) -> tuple[float, float] | None:
    """Extrae `(x/lon, y/lat)` desde un objeto GeoAlchemy2 o texto WKT."""
    if geom is None:
        return None
    if isinstance(geom, (WKBElement, WKTElement)):
        shape = to_shape(geom)
        return float(shape.x), float(shape.y)
    if isinstance(geom, str):
        wkt_text = geom.split(";", 1)[1] if ";" in geom else geom
        shape = shapely_wkt.loads(wkt_text)
        return float(shape.x), float(shape.y)
    return None


def _iter_geojson_positions(geometry: dict[str, Any]) -> list[tuple[float, float]]:
    """Extrae recursivamente todos los pares `(lon, lat)` de una geometría GeoJSON."""
    geom_type = geometry.get("type")
    if geom_type not in _VALID_GEOJSON_GEOMETRY_TYPES:
        raise GeoValidationError(f"Tipo de geometría GeoJSON no admitido: '{geom_type}'.")

    if geom_type == "GeometryCollection":
        geometries = geometry.get("geometries")
        if not isinstance(geometries, list):
            raise GeoValidationError("GeometryCollection debe contener una lista 'geometries'.")
        points: list[tuple[float, float]] = []
        for sub_geom in geometries:
            if not isinstance(sub_geom, dict):
                raise GeoValidationError("Elemento inválido dentro de GeometryCollection.")
            points.extend(_iter_geojson_positions(sub_geom))
        return points

    coords = geometry.get("coordinates")
    if coords is None:
        raise GeoValidationError(f"La geometría '{geom_type}' carece de 'coordinates'.")

    collected: list[tuple[float, float]] = []

    def _walk(node: Any) -> None:
        if (
            isinstance(node, (list, tuple))
            and len(node) >= 2
            and isinstance(node[0], (int, float))
            and isinstance(node[1], (int, float))
        ):
            lon, lat = validate_wgs84(float(node[0]), float(node[1]))
            collected.append((lon, lat))
            return
        if isinstance(node, (list, tuple)):
            for child in node:
                _walk(child)
            return
        raise GeoValidationError("Estructura de coordenadas GeoJSON inválida.")

    _walk(coords)
    return collected


def validate_and_compute_geojson_bbox(
    payload: dict[str, Any],
) -> tuple[float, float, float, float] | None:
    """Valida un objeto GeoJSON (FeatureCollection, Feature o Geometry) y calcula su BBOX WGS84."""
    if not isinstance(payload, dict):
        raise GeoValidationError("El payload GeoJSON debe ser un objeto JSON.")

    obj_type = payload.get("type")
    points: list[tuple[float, float]] = []

    if obj_type == "FeatureCollection":
        features = payload.get("features")
        if not isinstance(features, list):
            raise GeoValidationError("FeatureCollection debe contener una lista 'features'.")
        for feature in features:
            if not isinstance(feature, dict) or feature.get("type") != "Feature":
                raise GeoValidationError("Cada elemento de 'features' debe ser un objeto Feature.")
            geom = feature.get("geometry")
            if geom is not None:
                if not isinstance(geom, dict):
                    raise GeoValidationError("La propiedad 'geometry' de un Feature debe ser objeto.")
                points.extend(_iter_geojson_positions(geom))
    elif obj_type == "Feature":
        geom = payload.get("geometry")
        if geom is not None:
            if not isinstance(geom, dict):
                raise GeoValidationError("La propiedad 'geometry' del Feature debe ser un objeto.")
            points.extend(_iter_geojson_positions(geom))
    elif obj_type in _VALID_GEOJSON_GEOMETRY_TYPES:
        points.extend(_iter_geojson_positions(payload))
    else:
        raise GeoValidationError(
            "El GeoJSON debe ser de tipo FeatureCollection, Feature o una geometría válida."
        )

    if not points:
        return None

    lons = [p[0] for p in points]
    lats = [p[1] for p in points]
    return min(lons), min(lats), max(lons), max(lats)
