# ==============================================================================
# Dockerfile multi-etapa (no-root) — Backend FastAPI + PostGIS + pyproj + Pillow
# Contexto de construcción: ./backend
# ==============================================================================

# --- Etapa 1: Construcción de dependencias en entorno virtual aislado ---
FROM python:3.12-slim-bookworm AS builder

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    pkg-config \
    libpq-dev \
    libproj-dev \
    proj-data \
    proj-bin \
    libgeos-dev \
    libjpeg62-turbo-dev \
    zlib1g-dev \
    libwebp-dev \
    libffi-dev \
    && rm -rf /var/lib/apt/lists/*

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

WORKDIR /build

# Instala el paquete y todas las dependencias declaradas en pyproject.toml
COPY pyproject.toml ./
COPY app ./app

RUN pip install --upgrade pip wheel && \
    pip install --no-cache-dir .


# --- Etapa 2: Imagen runtime mínima sin privilegios de root ---
FROM python:3.12-slim-bookworm AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:$PATH" \
    MEDIA_ROOT=/data/media

# Bibliotecas compartidas mínimas para psycopg, pyproj, shapely y Pillow
RUN apt-get update && apt-get install -y --no-install-recommends \
    libpq5 \
    libproj25 \
    proj-data \
    libgeos-c1v5 \
    libjpeg62-turbo \
    libwebp7 \
    zlib1g \
    && rm -rf /var/lib/apt/lists/*

# Usuario no-root dedicado (UID/GID 10001)
RUN groupadd --gid 10001 appuser && \
    useradd --uid 10001 --gid 10001 --shell /usr/sbin/nologin --create-home appuser

WORKDIR /app

COPY --from=builder /opt/venv /opt/venv
COPY --chown=appuser:appuser alembic.ini ./
COPY --chown=appuser:appuser alembic ./alembic
COPY --chown=appuser:appuser app ./app

# Directorio de almacenamiento multimedia compartido con Nginx (:ro en frontend)
RUN mkdir -p /data/media && \
    chown -R appuser:appuser /data/media && \
    chmod 0755 /data/media

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
    CMD ["python", "-c", "import sys, urllib.request; r = urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health', timeout=4); sys.exit(0 if r.status == 200 else 1)"]

CMD ["sh", "-c", "alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips='*'"]
