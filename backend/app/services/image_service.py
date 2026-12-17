"""Procesado de fotografías de campo: validación, EXIF GPS, rotación y miniatura WebP."""

from __future__ import annotations

import hashlib
import io
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

import piexif
from PIL import Image, ImageOps, UnidentifiedImageError

from app.core.config import get_settings
from app.services.geo_service import GeoValidationError, validate_wgs84

ALLOWED_IMAGE_FORMATS = {"JPEG", "PNG", "WEBP", "MPO"}


class ImageProcessingError(ValueError):
    """Error al validar o transformar una fotografía subida."""


@dataclass(slots=True)
class ProcessedImage:
    """Resultado completo del procesado de una imagen de inspección."""

    photo_bytes: bytes
    thumb_bytes: bytes
    file_size_bytes: int
    width_px: int
    height_px: int
    sha256: str
    exif_metadata: dict[str, Any]
    exif_lon: float | None
    exif_lat: float | None
    exif_altitude_m: float | None
    exif_captured_at: datetime | None


def _decode_exif_str(value: Any) -> str | None:
    """Decodifica cadenas EXIF procedentes de `piexif` (bytes o str)."""
    if value is None:
        return None
    if isinstance(value, bytes):
        text = value.decode("utf-8", errors="ignore").strip("\x00 ").strip()
        return text or None
    text = str(value).strip("\x00 ").strip()
    return text or None


def _rational_to_float(value: Any) -> float | None:
    """Convierte un racional EXIF `(num, den)` o escalar Pillow a `float`."""
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, tuple) and len(value) == 2:
        num, den = value
        if den == 0:
            return None
        return float(num) / float(den)
    # Pillow IFDRational
    try:
        return float(value)
    except (TypeError, ValueError, ZeroDivisionError):
        return None


def _dms_to_decimal(dms: Any, ref: Any) -> float | None:
    """Convierte grados/minutos/segundos EXIF + hemisferio (N/S/E/W) a grados decimales."""
    if not dms or len(dms) != 3:
        return None
    deg = _rational_to_float(dms[0])
    minutes = _rational_to_float(dms[1])
    seconds = _rational_to_float(dms[2])
    if deg is None or minutes is None or seconds is None:
        return None

    decimal_val = deg + (minutes / 60.0) + (seconds / 3600.0)
    ref_str = (_decode_exif_str(ref) or "").upper()
    if ref_str in {"S", "W"}:
        decimal_val = -abs(decimal_val)
    return decimal_val


def _parse_exif_datetime(raw_value: str | None) -> datetime | None:
    """Convierte fechas EXIF (`YYYY:MM:DD HH:MM:SS`) a `datetime` UTC."""
    if not raw_value:
        return None
    for fmt in ("%Y:%m:%d %H:%M:%S", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(raw_value, fmt).replace(tzinfo=UTC)
        except ValueError:
            continue
    return None


def extract_exif_metadata(raw_bytes: bytes) -> dict[str, Any]:
    """Extrae metadatos EXIF relevantes (GPS, fecha original, cámara y orientación)."""
    result: dict[str, Any] = {}
    exif_dict: dict[str, Any] | None = None

    try:
        exif_dict = piexif.load(raw_bytes)
    except Exception:
        exif_dict = None

    if exif_dict:
        zeroth = exif_dict.get("0th", {}) or {}
        exif_ifd = exif_dict.get("Exif", {}) or {}
        gps_ifd = exif_dict.get("GPS", {}) or {}

        make = _decode_exif_str(zeroth.get(piexif.ImageIFD.Make))
        model = _decode_exif_str(zeroth.get(piexif.ImageIFD.Model))
        orientation = zeroth.get(piexif.ImageIFD.Orientation)
        dt_original = _decode_exif_str(
            exif_ifd.get(piexif.ExifIFD.DateTimeOriginal)
            or exif_ifd.get(piexif.ExifIFD.DateTimeDigitized)
            or zeroth.get(piexif.ImageIFD.DateTime)
        )

        if make:
            result["make"] = make
        if model:
            result["model"] = model
        if isinstance(orientation, int):
            result["orientation"] = orientation
        if dt_original:
            result["datetime_original"] = dt_original

        lat = _dms_to_decimal(
            gps_ifd.get(piexif.GPSIFD.GPSLatitude),
            gps_ifd.get(piexif.GPSIFD.GPSLatitudeRef),
        )
        lon = _dms_to_decimal(
            gps_ifd.get(piexif.GPSIFD.GPSLongitude),
            gps_ifd.get(piexif.GPSIFD.GPSLongitudeRef),
        )
        if lon is not None and lat is not None:
            try:
                valid_lon, valid_lat = validate_wgs84(lon, lat)
                result["gps_lon_wgs84"] = round(valid_lon, 7)
                result["gps_lat_wgs84"] = round(valid_lat, 7)
            except GeoValidationError:
                pass

        altitude = _rational_to_float(gps_ifd.get(piexif.GPSIFD.GPSAltitude))
        if altitude is not None:
            alt_ref = gps_ifd.get(piexif.GPSIFD.GPSAltitudeRef, 0)
            if isinstance(alt_ref, bytes):
                alt_ref_int = alt_ref[0] if alt_ref else 0
            else:
                alt_ref_int = int(alt_ref)
            if alt_ref_int == 1:
                altitude = -abs(altitude)
            result["gps_altitude_m"] = round(altitude, 2)

    return result


def process_uploaded_image(
    raw_bytes: bytes,
    max_size_bytes: int | None = None,
    thumb_max_width_px: int | None = None,
) -> ProcessedImage:
    """Valida la imagen, extrae EXIF, aplica rotación automática y genera miniatura WebP."""
    settings = get_settings()
    max_bytes = max_size_bytes if max_size_bytes is not None else settings.MAX_UPLOAD_SIZE_BYTES
    thumb_width = (
        thumb_max_width_px if thumb_max_width_px is not None else settings.THUMBNAIL_MAX_WIDTH_PX
    )

    if not raw_bytes:
        raise ImageProcessingError("El archivo de fotografía está vacío.")
    if len(raw_bytes) > max_bytes:
        max_mb = max_bytes / (1024 * 1024)
        raise ImageProcessingError(
            f"La fotografía supera el tamaño máximo permitido ({max_mb:.0f} MB)."
        )

    # 1. Validar formato real mediante Pillow
    try:
        with Image.open(io.BytesIO(raw_bytes)) as probe_img:
            detected_format = (probe_img.format or "").upper()
            probe_img.verify()
    except (UnidentifiedImageError, OSError, SyntaxError) as exc:
        raise ImageProcessingError("El archivo adjunto no es una imagen válida.") from exc

    if detected_format not in ALLOWED_IMAGE_FORMATS:
        raise ImageProcessingError(
            f"Formato de imagen no soportado ({detected_format}). Use JPEG, PNG o WebP."
        )

    # 2. Extraer EXIF antes de normalizar orientación
    exif_metadata = extract_exif_metadata(raw_bytes)
    exif_metadata["source_format"] = detected_format

    # 3. Abrir, aplicar rotación EXIF y generar JPEG normalizado + miniatura WebP
    with Image.open(io.BytesIO(raw_bytes)) as opened_img:
        transposed = ImageOps.exif_transpose(opened_img)
        if transposed.mode != "RGB":
            transposed = transposed.convert("RGB")

        width_px, height_px = transposed.size

        photo_buffer = io.BytesIO()
        transposed.save(
            photo_buffer,
            format="JPEG",
            quality=90,
            optimize=True,
        )
        photo_bytes = photo_buffer.getvalue()

        thumb_img = transposed.copy()
        if thumb_img.width > thumb_width:
            new_height = max(1, round(thumb_img.height * (thumb_width / thumb_img.width)))
            thumb_img = thumb_img.resize((thumb_width, new_height), Image.Resampling.LANCZOS)

        thumb_buffer = io.BytesIO()
        thumb_img.save(thumb_buffer, format="WEBP", quality=80, method=4)
        thumb_bytes = thumb_buffer.getvalue()

    sha256_hex = hashlib.sha256(photo_bytes).hexdigest()

    return ProcessedImage(
        photo_bytes=photo_bytes,
        thumb_bytes=thumb_bytes,
        file_size_bytes=len(photo_bytes),
        width_px=width_px,
        height_px=height_px,
        sha256=sha256_hex,
        exif_metadata=exif_metadata,
        exif_lon=exif_metadata.get("gps_lon_wgs84"),
        exif_lat=exif_metadata.get("gps_lat_wgs84"),
        exif_altitude_m=exif_metadata.get("gps_altitude_m"),
        exif_captured_at=_parse_exif_datetime(exif_metadata.get("datetime_original")),
    )
