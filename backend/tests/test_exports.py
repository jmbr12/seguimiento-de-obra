"""Pruebas de exportación GeoJSON/CSV y control RBAC en descargas."""

from __future__ import annotations

import csv
import io
import json
import uuid
from collections.abc import Callable

from fastapi.testclient import TestClient

from app.db.models import Front, Project, User
from tests.conftest import build_synthetic_jpeg


def test_exports_geojson_csv_format_and_rbac(
    client: TestClient,
    demo_catalog: dict[str, object],
    auth_headers: Callable[[User], dict[str, str]],
) -> None:
    """Valida RBAC (403 para inspector, 200 para jefe/admin) y estructura exacta de CSV/GeoJSON."""
    inspector = demo_catalog["inspector"]
    jefe = demo_catalog["jefe"]
    project = demo_catalog["project"]
    front_1 = demo_catalog["front_1"]
    assert isinstance(inspector, User)
    assert isinstance(jefe, User)
    assert isinstance(project, Project)
    assert isinstance(front_1, Front)

    # Crear una inspección de muestra con coordenadas WGS84 conocidas
    meta = {
        "client_uuid": str(uuid.uuid4()),
        "project_id": str(project.id),
        "front_id": str(front_1.id),
        "pk_raw": "0+080",
        "status": "avance",
        "note": "Hormigonado de losa ejecutado sin incidencias",
        "captured_at": "2026-04-01T11:30:00Z",
        "lon_wgs84": -3.0,
        "lat_wgs84": 40.0,
        "altitude_m": 620.4,
        "gps_accuracy_m": 3.5,
        "location_source": "browser_gps",
    }
    create_resp = client.post(
        "/api/v1/inspections",
        headers=auth_headers(inspector),
        files={"photo": ("avance.jpg", build_synthetic_jpeg(lon=-3.0, lat=40.0), "image/jpeg")},
        data={"metadata": json.dumps(meta)},
    )
    assert create_resp.status_code == 201

    # Inspector no tiene permiso para exportar
    assert (
        client.get("/api/v1/exports/geojson", headers=auth_headers(inspector)).status_code
        == 403
    )
    assert (
        client.get("/api/v1/exports/csv", headers=auth_headers(inspector)).status_code == 403
    )

    # Jefe exporta GeoJSON
    geojson_resp = client.get("/api/v1/exports/geojson", headers=auth_headers(jefe))
    assert geojson_resp.status_code == 200
    fc = geojson_resp.json()
    assert fc["type"] == "FeatureCollection"
    assert len(fc["features"]) == 1
    props = fc["features"][0]["properties"]
    assert props["projected_srid"] == 25830
    assert abs(props["x_utm"] - 500000.0) < 0.01
    assert props["lon_wgs84"] == -3.0
    assert props["lat_wgs84"] == 40.0

    # Jefe exporta CSV UTF-8 con BOM y delimitador ';'
    csv_resp = client.get("/api/v1/exports/csv", headers=auth_headers(jefe))
    assert csv_resp.status_code == 200
    assert csv_resp.content.startswith(b"\xef\xbb\xbf")  # BOM UTF-8

    decoded = csv_resp.content.decode("utf-8-sig")
    rows = list(csv.DictReader(io.StringIO(decoded), delimiter=";"))
    assert len(rows) == 1
    row = rows[0]
    assert row["frente_codigo"] == "TR01"
    assert row["pk_m"] == "80.000"
    assert row["lon_wgs84_deg"] == "-3.0000000"
    assert row["lat_wgs84_deg"] == "40.0000000"
    assert abs(float(row["x_etrs89_utm30n_m"]) - 500000.0) < 0.01
    assert row["altitud_m"] == "620.40"
    assert row["precision_gps_m"] == "3.50"
