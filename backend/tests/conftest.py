"""Fixtures compartidas para pruebas unitarias y de integración FastAPI."""

from __future__ import annotations

import io
from collections.abc import Callable, Generator
from pathlib import Path

import piexif
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.deps import get_storage
from app.core.config import get_settings
from app.core.security import create_access_token, hash_password
from app.db.base import Base
from app.db.models import Front, Project, User, UserRole
from app.db.session import get_db
from app.main import create_app
from app.services.geo_service import make_point_geom
from app.services.storage_service import LocalFilesystemStorage


def _decimal_to_dms_rationals(value: float) -> tuple[tuple[int, int], tuple[int, int], tuple[int, int]]:
    """Convierte grados decimales a tupla EXIF DMS racional."""
    abs_val = abs(value)
    deg = int(abs_val)
    minutes_float = (abs_val - deg) * 60.0
    minutes = int(minutes_float)
    seconds_float = (minutes_float - minutes) * 60.0
    return ((deg, 1), (minutes, 1), (round(seconds_float * 10000), 10000))


def build_synthetic_jpeg(
    *,
    width: int = 800,
    height: int = 600,
    lon: float | None = None,
    lat: float | None = None,
    altitude_m: float | None = None,
    orientation: int = 1,
    make: str = "CameraTest",
    model: str = "FieldCam 1",
    datetime_original: str = "2026:04:01 10:15:30",
) -> bytes:
    """Genera un JPEG sintético en memoria con metadatos EXIF GPS/Orientación opcionales."""
    img = Image.new("RGB", (width, height), color=(34, 112, 168))
    zeroth_ifd: dict[int, object] = {
        piexif.ImageIFD.Make: make.encode("utf-8"),
        piexif.ImageIFD.Model: model.encode("utf-8"),
        piexif.ImageIFD.Orientation: orientation,
    }
    exif_ifd: dict[int, object] = {
        piexif.ExifIFD.DateTimeOriginal: datetime_original.encode("utf-8"),
    }
    gps_ifd: dict[int, object] = {}

    if lon is not None and lat is not None:
        gps_ifd[piexif.GPSIFD.GPSLatitudeRef] = b"N" if lat >= 0 else b"S"
        gps_ifd[piexif.GPSIFD.GPSLatitude] = _decimal_to_dms_rationals(lat)
        gps_ifd[piexif.GPSIFD.GPSLongitudeRef] = b"E" if lon >= 0 else b"W"
        gps_ifd[piexif.GPSIFD.GPSLongitude] = _decimal_to_dms_rationals(lon)

    if altitude_m is not None:
        gps_ifd[piexif.GPSIFD.GPSAltitudeRef] = 1 if altitude_m < 0 else 0
        gps_ifd[piexif.GPSIFD.GPSAltitude] = (round(abs(altitude_m) * 100), 100)

    exif_bytes = piexif.dump({"0th": zeroth_ifd, "Exif": exif_ifd, "GPS": gps_ifd})
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=88, exif=exif_bytes)
    return buf.getvalue()


@pytest.fixture()
def db_session() -> Generator[Session, None, None]:
    """Crea una base SQLite en memoria por prueba con el esquema ORM completo."""
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    Base.metadata.create_all(bind=engine)
    testing_session_local = sessionmaker(
        bind=engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
        class_=Session,
    )
    session = testing_session_local()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


@pytest.fixture()
def storage(tmp_path: Path) -> LocalFilesystemStorage:
    """Almacenamiento temporal aislado en disco para pruebas."""
    return LocalFilesystemStorage(tmp_path / "media")


@pytest.fixture()
def client(
    db_session: Session,
    storage: LocalFilesystemStorage,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[TestClient, None, None]:
    """Cliente HTTP FastAPI con dependencias de BD y almacenamiento sobreescritas."""
    monkeypatch.setenv("AUTO_SEED_ON_STARTUP", "false")
    monkeypatch.setenv("USE_X_ACCEL_REDIRECT", "false")
    get_settings.cache_clear()

    app = create_app()

    def _override_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_storage] = lambda: storage

    with TestClient(app) as test_client:
        yield test_client

    app.dependency_overrides.clear()
    get_settings.cache_clear()


@pytest.fixture()
def demo_catalog(db_session: Session) -> dict[str, object]:
    """Crea proyecto demo, dos frentes y tres usuarios con roles diferenciados."""
    inspector = User(
        email="inspector@obra-demo.local",
        full_name="Inspector Campo",
        password_hash=hash_password("Inspector123!"),
        role=UserRole.INSPECTOR,
        is_active=True,
    )
    jefe = User(
        email="jefe@obra-demo.local",
        full_name="Jefe de Unidad",
        password_hash=hash_password("JefeUnidad123!"),
        role=UserRole.JEFE_UNIDAD,
        is_active=True,
    )
    admin = User(
        email="admin@obra-demo.local",
        full_name="Administrador Demo",
        password_hash=hash_password("AdminDemo123!"),
        role=UserRole.ADMIN,
        is_active=True,
    )
    project = Project(
        code="DEMO-01",
        slug="proyecto-demo",
        name="Proyecto Demo",
        projected_srid=25830,
        default_center=make_point_geom(-1.1307, 37.9922, srid=4326, use_wkt_element=False),
        default_zoom=14,
        is_active=True,
    )
    db_session.add_all([inspector, jefe, admin, project])
    db_session.flush()

    front_1 = Front(
        project_id=project.id,
        code="TR01",
        slug="tramo-01",
        name="Tramo 01",
        sort_order=10,
        is_active=True,
    )
    front_2 = Front(
        project_id=project.id,
        code="TR02",
        slug="tramo-02",
        name="Tramo 02",
        sort_order=20,
        is_active=True,
    )
    db_session.add_all([front_1, front_2])
    db_session.commit()

    return {
        "inspector": inspector,
        "jefe": jefe,
        "admin": admin,
        "project": project,
        "front_1": front_1,
        "front_2": front_2,
    }


@pytest.fixture()
def auth_headers() -> Callable[[User], dict[str, str]]:
    """Genera cabeceras `Authorization: Bearer` válidas para cualquier usuario de prueba."""

    def _builder(user: User) -> dict[str, str]:
        token = create_access_token(user.id, user.role.value)
        return {"Authorization": f"Bearer {token}"}

    return _builder
