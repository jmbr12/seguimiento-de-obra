"""Pruebas de integración de API de inspecciones, idempotencia, RBAC y auditoría."""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import AuditLog, Front, Project, User
from tests.conftest import build_synthetic_jpeg


def _post_inspection(
    client: TestClient,
    headers: dict[str, str],
    *,
    project: Project,
    front: Front,
    client_uuid: uuid.UUID,
    pk_raw: str | None = "12+450",
    status_value: str = "incidencia",
    note: str = "Fisura superficial en zapata de estribo",
    lon: float | None = -1.1307,
    lat: float | None = 37.9922,
    location_source: str = "browser_gps",
    jpeg_bytes: bytes | None = None,
):
    photo_data = jpeg_bytes or build_synthetic_jpeg(lon=lon, lat=lat)
    meta = {
        "client_uuid": str(client_uuid),
        "project_id": str(project.id),
        "front_id": str(front.id),
        "pk_raw": pk_raw,
        "status": status_value,
        "note": note,
        "captured_at": "2026-04-01T10:20:00Z",
        "lon_wgs84": lon,
        "lat_wgs84": lat,
        "gps_accuracy_m": 4.2,
        "location_source": location_source,
    }
    return client.post(
        "/api/v1/inspections",
        headers=headers,
        files={"photo": ("captura.jpg", photo_data, "image/jpeg")},
        data={"metadata": json.dumps(meta)},
    )


def test_health_endpoint(client: TestClient) -> None:
    """Verifica el endpoint de salud del servicio."""
    resp = client.get("/api/v1/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok", "database": "ok"}


def test_create_inspection_idempotency_and_dual_coordinates(
    client: TestClient,
    demo_catalog: dict[str, object],
    auth_headers: Callable[[User], dict[str, str]],
) -> None:
    """Valida cálculo dual WGS84/UTM, idempotencia estricta por client_uuid y descarga de foto/thumb."""
    inspector = demo_catalog["inspector"]
    project = demo_catalog["project"]
    front_1 = demo_catalog["front_1"]
    assert isinstance(inspector, User)
    assert isinstance(project, Project)
    assert isinstance(front_1, Front)

    headers = auth_headers(inspector)
    capture_uuid = uuid.uuid4()

    first_resp = _post_inspection(
        client,
        headers,
        project=project,
        front=front_1,
        client_uuid=capture_uuid,
        pk_raw="PK 12+450.5",
    )
    assert first_resp.status_code == 201
    created = first_resp.json()
    assert created["client_uuid"] == str(capture_uuid)
    assert created["pk_meters"] == 12450.5
    assert created["projected_srid"] == 25830
    assert created["x_utm"] is not None
    assert created["y_utm"] is not None
    assert created["front_code"] == "TR01"

    # Reintento offline con el mismo client_uuid -> 200 OK y mismo ID sin duplicar
    replay_resp = _post_inspection(
        client,
        headers,
        project=project,
        front=front_1,
        client_uuid=capture_uuid,
        pk_raw="PK 12+450.5",
    )
    assert replay_resp.status_code == 200
    assert replay_resp.json()["id"] == created["id"]

    # Listado confirma exactamente 1 inspección
    list_resp = client.get("/api/v1/inspections", headers=headers)
    assert list_resp.status_code == 200
    assert list_resp.json()["total"] == 1

    # Foto y miniatura autenticadas accesibles
    photo_resp = client.get(created["photo_url"], headers=headers)
    assert photo_resp.status_code == 200
    assert photo_resp.headers["content-type"].startswith("image/jpeg")

    thumb_resp = client.get(created["thumb_url"], headers=headers)
    assert thumb_resp.status_code == 200
    assert thumb_resp.headers["content-type"].startswith("image/webp")

    # Sin token devuelve 401
    unauth_resp = client.get(created["photo_url"])
    assert unauth_resp.status_code == 401


def test_patch_recalculates_geometry_and_soft_delete_rbac(
    client: TestClient,
    db_session: Session,
    demo_catalog: dict[str, object],
    auth_headers: Callable[[User], dict[str, str]],
) -> None:
    """Comprueba RBAC (inspector vs jefe_unidad vs admin), recálculo UTM en PATCH y borrado lógico."""
    inspector = demo_catalog["inspector"]
    jefe = demo_catalog["jefe"]
    admin = demo_catalog["admin"]
    project = demo_catalog["project"]
    front_1 = demo_catalog["front_1"]
    assert isinstance(inspector, User)
    assert isinstance(jefe, User)
    assert isinstance(admin, User)
    assert isinstance(project, Project)
    assert isinstance(front_1, Front)

    # Solo admin puede listar usuarios
    assert client.get("/api/v1/users", headers=auth_headers(inspector)).status_code == 403
    assert client.get("/api/v1/users", headers=auth_headers(jefe)).status_code == 403
    assert client.get("/api/v1/users", headers=auth_headers(admin)).status_code == 200

    # Crear inspección como inspector
    create_resp = _post_inspection(
        client,
        auth_headers(inspector),
        project=project,
        front=front_1,
        client_uuid=uuid.uuid4(),
    )
    assert create_resp.status_code == 201
    inspection_id = create_resp.json()["id"]
    old_x_utm = create_resp.json()["x_utm"]

    # Jefe actualiza coordenadas y PK -> recalcula x_utm/y_utm y pk_meters + registra audit_logs
    patch_resp = client.patch(
        f"/api/v1/inspections/{inspection_id}",
        headers=auth_headers(jefe),
        json={
            "status": "control_calidad",
            "pk_raw": "15+000",
            "lon_wgs84": -3.0,
            "lat_wgs84": 40.0,
            "note": "Reubicada y verificada en obra",
        },
    )
    assert patch_resp.status_code == 200
    updated = patch_resp.json()
    assert updated["status"] == "control_calidad"
    assert updated["pk_meters"] == 15000.0
    assert updated["x_utm"] != old_x_utm
    assert abs(updated["x_utm"] - 500000.0) < 0.01

    # Inspector NO puede eliminar lógicamente -> 403
    del_forbidden = client.delete(
        f"/api/v1/inspections/{inspection_id}",
        headers=auth_headers(inspector),
    )
    assert del_forbidden.status_code == 403

    # Jefe sí puede eliminar lógicamente -> 204 y desaparece de listados
    del_ok = client.delete(
        f"/api/v1/inspections/{inspection_id}",
        headers=auth_headers(jefe),
    )
    assert del_ok.status_code == 204
    assert (
        client.get(
            f"/api/v1/inspections/{inspection_id}",
            headers=auth_headers(jefe),
        ).status_code
        == 404
    )

    # Verificar registro en audit_logs
    logs = db_session.scalars(
        select(AuditLog).where(AuditLog.entity_type == "inspection")
    ).all()
    actions = {log.action for log in logs}
    assert {"update", "soft_delete"}.issubset(actions)


def test_x_accel_redirect_header_when_enabled(
    client: TestClient,
    demo_catalog: dict[str, object],
    auth_headers: Callable[[User], dict[str, str]],
    monkeypatch,
) -> None:
    """Comprueba que con USE_X_ACCEL_REDIRECT=True se devuelve cabecera interna de Nginx."""
    from app.core.config import get_settings

    inspector = demo_catalog["inspector"]
    project = demo_catalog["project"]
    front_1 = demo_catalog["front_1"]
    assert isinstance(inspector, User)
    assert isinstance(project, Project)
    assert isinstance(front_1, Front)

    headers = auth_headers(inspector)
    create_resp = _post_inspection(
        client,
        headers,
        project=project,
        front=front_1,
        client_uuid=uuid.uuid4(),
    )
    assert create_resp.status_code == 201
    created = create_resp.json()

    monkeypatch.setenv("USE_X_ACCEL_REDIRECT", "true")
    get_settings.cache_clear()
    try:
        photo_resp = client.get(created["photo_url"], headers=headers)
        assert photo_resp.status_code == 200
        assert photo_resp.headers["x-accel-redirect"].startswith("/internal-media/")
        assert photo_resp.content == b""
    finally:
        monkeypatch.setenv("USE_X_ACCEL_REDIRECT", "false")
        get_settings.cache_clear()
