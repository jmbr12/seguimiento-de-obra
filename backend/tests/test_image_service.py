"""Pruebas unitarias de extracción EXIF GPS, rotación automática y miniaturas WebP."""

from __future__ import annotations

import io

import pytest
from PIL import Image

from app.services.image_service import ImageProcessingError, process_uploaded_image
from tests.conftest import build_synthetic_jpeg


def test_process_jpeg_with_exif_gps_and_orientation() -> None:
    """Extrae GPS DMS con signo correcto, aplica orientación EXIF 6 (90°) y crea miniatura WebP."""
    raw_jpeg = build_synthetic_jpeg(
        width=1200,
        height=800,
        lon=-1.1307,
        lat=37.9922,
        altitude_m=42.5,
        orientation=6,  # Rotación 90° en sentido horario -> dimensiones finales 800x1200
        make="DemoPhone",
        model="FieldPro X",
    )

    processed = process_uploaded_image(raw_jpeg)

    # EXIF GPS con signo Oeste negativo y Norte positivo
    assert processed.exif_lon is not None
    assert processed.exif_lat is not None
    assert abs(processed.exif_lon - (-1.1307)) < 1e-4
    assert abs(processed.exif_lat - 37.9922) < 1e-4
    assert processed.exif_altitude_m == pytest.approx(42.5, abs=0.05)
    assert processed.exif_metadata["make"] == "DemoPhone"
    assert processed.exif_metadata["model"] == "FieldPro X"
    assert processed.exif_metadata["orientation"] == 6

    # Orientación aplicada (1200x800 rotada 90° -> 800x1200)
    assert (processed.width_px, processed.height_px) == (800, 1200)
    assert len(processed.sha256) == 64
    assert processed.file_size_bytes == len(processed.photo_bytes)

    # Miniatura WebP con ancho máximo <= 400 px
    with Image.open(io.BytesIO(processed.thumb_bytes)) as thumb:
        assert thumb.format == "WEBP"
        assert thumb.width == 400
        assert thumb.height == 600


def test_process_image_rejects_oversized_and_invalid_payloads() -> None:
    """Rechaza archivos vacíos, corruptos o superiores al límite de tamaño configurado."""
    with pytest.raises(ImageProcessingError):
        process_uploaded_image(b"")

    with pytest.raises(ImageProcessingError):
        process_uploaded_image(b"esto-no-es-una-imagen-valida")

    small_jpeg = build_synthetic_jpeg(width=200, height=150)
    with pytest.raises(ImageProcessingError):
        process_uploaded_image(small_jpeg, max_size_bytes=100)
