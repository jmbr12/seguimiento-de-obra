"""Abstracción de almacenamiento de fotografías y miniaturas (local + stub S3/MinIO)."""

from __future__ import annotations

import os
import tempfile
from abc import ABC, abstractmethod
from datetime import datetime
from pathlib import Path, PurePosixPath

from app.core.config import get_settings
from app.services.geo_service import sanitize_filename_segment, slugify_code


class StorageError(RuntimeError):
    """Error de lectura/escritura o seguridad en el backend de almacenamiento."""


def build_inspection_media_paths(
    project_slug: str,
    front_slug: str,
    front_code: str,
    captured_at: datetime,
    pk_raw: str | None,
    short_code: str,
) -> tuple[str, str]:
    """Construye las rutas relativas POSIX estandarizadas para foto principal y miniatura.

    Convención:
        - Foto: `<project_slug>/<front_slug>/<AAAA-MM>/<AAAA-MM-DD>_<HHMM>_<FrontCode>_<PK_sanitizado>_<ShortCode>.jpg`
        - Miniatura: `<project_slug>/<front_slug>/<AAAA-MM>/thumbs/<...>_thumb.webp`
    """
    safe_project = slugify_code(project_slug)
    safe_front = slugify_code(front_slug)
    safe_front_code = sanitize_filename_segment(front_code, fallback="FRENTE", max_length=20)
    safe_pk = sanitize_filename_segment(pk_raw, fallback="SINPK", max_length=24)
    safe_short = sanitize_filename_segment(short_code, fallback="000000", max_length=12)

    year_month = captured_at.strftime("%Y-%m")
    date_part = captured_at.strftime("%Y-%m-%d")
    time_part = captured_at.strftime("%H%M")
    stem = f"{date_part}_{time_part}_{safe_front_code}_{safe_pk}_{safe_short}"

    base_dir = PurePosixPath(safe_project) / safe_front / year_month
    photo_rel = str(base_dir / f"{stem}.jpg")
    thumb_rel = str(base_dir / "thumbs" / f"{stem}_thumb.webp")
    return photo_rel, thumb_rel


class StorageBackend(ABC):
    """Interfaz común de persistencia binaria para fotografía de obra."""

    @abstractmethod
    def save_bytes(self, relative_path: str, data: bytes) -> str:
        """Almacena bytes bajo la ruta relativa indicada y devuelve dicha ruta normalizada."""

    @abstractmethod
    def read_bytes(self, relative_path: str) -> bytes:
        """Lee y devuelve el contenido binario de la ruta relativa."""

    @abstractmethod
    def exists(self, relative_path: str) -> bool:
        """Comprueba si existe el recurso en el almacenamiento."""

    @abstractmethod
    def delete(self, relative_path: str) -> None:
        """Elimina un recurso si existe."""

    @abstractmethod
    def resolve_local_path(self, relative_path: str) -> Path | None:
        """Devuelve la ruta en disco local si el backend es de sistema de archivos."""


class LocalFilesystemStorage(StorageBackend):
    """Implementación en sistema de archivos local con escritura atómica y control anti-traversal."""

    def __init__(self, root_dir: Path | str) -> None:
        self.root_dir = Path(root_dir).resolve()
        self.root_dir.mkdir(parents=True, exist_ok=True)

    def _safe_resolve(self, relative_path: str) -> Path:
        clean_rel = relative_path.lstrip("/\\")
        candidate = (self.root_dir / clean_rel).resolve()
        try:
            candidate.relative_to(self.root_dir)
        except ValueError as exc:
            raise StorageError("Intento de acceso fuera del directorio raíz de medios.") from exc
        return candidate

    def save_bytes(self, relative_path: str, data: bytes) -> str:
        target = self._safe_resolve(relative_path)
        target.parent.mkdir(parents=True, exist_ok=True)

        fd, tmp_name = tempfile.mkstemp(prefix=".tmp_", dir=str(target.parent))
        try:
            with os.fdopen(fd, "wb") as handle:
                handle.write(data)
            # Permisos 0644 para permitir lectura solo-lectura desde Nginx (X-Accel-Redirect)
            os.chmod(tmp_name, 0o644)
            os.replace(tmp_name, target)
        except Exception:
            if os.path.exists(tmp_name):
                os.unlink(tmp_name)
            raise

        return PurePosixPath(*target.relative_to(self.root_dir).parts).as_posix()

    def read_bytes(self, relative_path: str) -> bytes:
        target = self._safe_resolve(relative_path)
        if not target.is_file():
            raise FileNotFoundError(f"Archivo no encontrado: {relative_path}")
        return target.read_bytes()

    def exists(self, relative_path: str) -> bool:
        target = self._safe_resolve(relative_path)
        return target.is_file()

    def delete(self, relative_path: str) -> None:
        target = self._safe_resolve(relative_path)
        if target.is_file():
            target.unlink()

    def resolve_local_path(self, relative_path: str) -> Path | None:
        return self._safe_resolve(relative_path)


class S3StorageBackend(StorageBackend):
    """Stub documentado para futura migración a almacenamiento de objetos S3 / MinIO.

    Para habilitarlo en una fase posterior:
        1. Añadir `boto3` a las dependencias en `pyproject.toml`.
        2. Configurar variables `S3_ENDPOINT_URL`, `S3_BUCKET`, `S3_ACCESS_KEY` y `S3_SECRET_KEY`.
        3. Implementar `put_object`, `get_object`, `head_object` y `delete_object` con `boto3.client('s3')`.
    """

    def __init__(self, bucket: str, endpoint_url: str | None = None) -> None:
        self.bucket = bucket
        self.endpoint_url = endpoint_url

    def save_bytes(self, relative_path: str, data: bytes) -> str:
        raise NotImplementedError(
            "S3StorageBackend es un stub preparado para futura integración con S3/MinIO."
        )

    def read_bytes(self, relative_path: str) -> bytes:
        raise NotImplementedError(
            "S3StorageBackend es un stub preparado para futura integración con S3/MinIO."
        )

    def exists(self, relative_path: str) -> bool:
        raise NotImplementedError(
            "S3StorageBackend es un stub preparado para futura integración con S3/MinIO."
        )

    def delete(self, relative_path: str) -> None:
        raise NotImplementedError(
            "S3StorageBackend es un stub preparado para futura integración con S3/MinIO."
        )

    def resolve_local_path(self, relative_path: str) -> Path | None:
        return None


def get_storage_backend() -> StorageBackend:
    """Fábrica del backend de almacenamiento configurado."""
    settings = get_settings()
    return LocalFilesystemStorage(settings.MEDIA_ROOT)
