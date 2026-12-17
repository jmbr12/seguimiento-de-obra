"""Pruebas unitarias de transformación geodésica CRS, parseo PK y validación GeoJSON."""

from __future__ import annotations

import math
from decimal import Decimal

import pytest

from app.services.geo_service import (
    GeoValidationError,
    parse_pk,
    projected_to_wgs84,
    sanitize_filename_segment,
    validate_and_compute_geojson_bbox,
    validate_wgs84,
    wgs84_to_projected,
)


def test_wgs84_to_etrs89_utm30n_known_reference_point() -> None:
    """Verifica transformación EPSG:4326 -> EPSG:25830 en meridiano central (-3°, 40°N) con error < 0.01 m."""
    # Meridiano central de UTM 30N: X = 500000.000 m exacto; arco meridiano GRS80 * k0(0.9996) = 4427757.219 m
    x_m, y_m = wgs84_to_projected(lon=-3.0, lat=40.0, projected_srid=25830)

    assert abs(x_m - 500000.0) < 0.01
    assert abs(y_m - 4427757.219) < 0.01


@pytest.mark.parametrize(
    ("lon", "lat"),
    [
        (-3.0, 40.0),
        (-1.1307, 37.9922),
        (-3.70379, 40.416775),
        (-5.984459, 37.389092),
    ],
)
def test_roundtrip_wgs84_utm30n_precision(lon: float, lat: float) -> None:
    """Comprueba inversión ida y vuelta EPSG:4326 <-> EPSG:25830 con error < 0.001 m."""
    x_m, y_m = wgs84_to_projected(lon, lat, projected_srid=25830)
    lon_back, lat_back = projected_to_wgs84(x_m, y_m, projected_srid=25830)
    x_back, y_back = wgs84_to_projected(lon_back, lat_back, projected_srid=25830)

    assert math.hypot(x_back - x_m, y_back - y_m) < 0.001
    assert abs(lon_back - lon) < 1e-7
    assert abs(lat_back - lat) < 1e-7


@pytest.mark.parametrize(
    ("lon", "lat"),
    [
        (181.0, 40.0),
        (-180.5, 40.0),
        (-3.0, 91.0),
        (-3.0, -90.1),
        (float("nan"), 40.0),
        (-3.0, float("inf")),
    ],
)
def test_validate_wgs84_rejects_out_of_range(lon: float, lat: float) -> None:
    """Rechaza coordenadas geográficas fuera de dominio o no finitas."""
    with pytest.raises(GeoValidationError):
        validate_wgs84(lon, lat)


@pytest.mark.parametrize(
    ("pk_raw", "expected"),
    [
        ("12+450", Decimal("12450.000")),
        ("PK 12+450.5", Decimal("12450.500")),
        ("P.K. 12+450,25", Decimal("12450.250")),
        ("0+080", Decimal("80.000")),
        ("-0+050", Decimal("-50.000")),
        ("12+450 m", Decimal("12450.000")),
        ("1450.5", Decimal("1450.500")),
        ("Estribo Norte", None),
        ("", None),
        (None, None),
    ],
)
def test_parse_pk_variants(pk_raw: str | None, expected: Decimal | None) -> None:
    """Verifica el parseo robusto de distintos formatos de Punto Kilométrico a metros."""
    assert parse_pk(pk_raw) == expected


def test_sanitize_filename_segment() -> None:
    """Normaliza acentos, símbolos y textos vacíos para nombres de archivo seguros."""
    assert sanitize_filename_segment("PK 12+450") == "PK_12-450"
    assert sanitize_filename_segment("Túnel Norte / Boca 1") == "Tunel_Norte_Boca_1"
    assert sanitize_filename_segment("   ", fallback="SINPK") == "SINPK"


def test_validate_and_compute_geojson_bbox() -> None:
    """Valida GeoJSON y calcula correctamente su envolvente WGS84."""
    payload = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"name": "Eje demo"},
                "geometry": {
                    "type": "LineString",
                    "coordinates": [[-1.15, 37.98], [-1.10, 38.01]],
                },
            }
        ],
    }
    assert validate_and_compute_geojson_bbox(payload) == (-1.15, 37.98, -1.10, 38.01)

    with pytest.raises(GeoValidationError):
        validate_and_compute_geojson_bbox({"type": "InvalidType"})
