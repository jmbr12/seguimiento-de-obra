# Registro de cambios (Changelog)

Todos los cambios relevantes del proyecto **Seguimiento de Obra** se documentan en este archivo siguiendo el formato [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el versionado semántico ([SemVer](https://semver.org/lang/es/)).

## [1.0.0] - 2026-12-17

### Añadido

- **Arquitectura y despliegue Docker (`docker-compose.yml`, `docker-compose.prod.yml`, `deploy/`)**:
  - Pila completa contenerizada con PostgreSQL 16 + PostGIS 3.4 Alpine, FastAPI (Python 3.12) y Nginx 1.27 Alpine en imágenes multi-etapa con usuarios sin privilegios (`appuser` UID `10001` y `nginx` en puerto interno `8080`).
  - Configuración de producción con soporte por defecto para **Traefik** (HTTPS automático Let's Encrypt) y perfil alternativo **`cloudflare`** con `cloudflared`, sin puertos de base de datos ni de aplicación expuestos directamente al host.
  - Configuración Nginx (`deploy/nginx/default.conf`) con enrutamiento SPA, cabeceras `no-cache, no-store, must-revalidate` para artefactos PWA (`sw.js`, `registerSW.js`, `manifest.webmanifest`, `index.html`), activos `/assets/` inmutables, proxy `/api/` hasta `25 MB` y descarga autenticada mediante `X-Accel-Redirect` (`/internal-media/` con directiva `internal;`).
  - Script operativo de copias de seguridad PostGIS + almacenamiento multimedia con retención automática y verificación `SHA-256` (`deploy/scripts/backup_db.sh`).
  - Pipeline de integración continua en GitHub Actions (`.github/workflows/ci.yml`) con pruebas `pytest`, comprobación `ruff`, chequeo estricto `tsc --noEmit`, compilación Vite PWA y validación de `docker compose config` y builds multi-etapa.

- **Backend REST y motor geoespacial (`backend/`)**:
  - API REST `/api/v1` en FastAPI + SQLAlchemy 2.0 (`psycopg` v3) + GeoAlchemy2 + migración inicial Alembic (`0001_initial_schema.py`) con extensiones `postgis`, `pgcrypto` y `pg_trgm`, índices espaciales `GIST`, compuestos parciales y `GIN` textuales.
  - Autenticación JWT con contraseñas `Argon2id`, cookie de refresco `HttpOnly`, control de acceso basado en roles (`inspector`, `jefe_unidad`, `admin`) y auditoría JSONB (`audit_logs`).
  - Transformación geodésica bidireccional **WGS84 (`EPSG:4326`) <-> ETRS89 / UTM 30N (`EPSG:25830`)** (o SRID proyectado configurable por proyecto) mediante `pyproj` con `always_xy=True` y parseo estructurado de puntos kilométricos (`PK`) a metros (`Decimal`).
  - Procesamiento fotográfico en servidor con Pillow/`piexif`: extracción EXIF GPS, rotación automática, normalización JPEG, miniaturas WebP (`<= 400 px`), cálculo `SHA-256` y almacenamiento estructurado con idempotencia estricta por `client_uuid`.
  - Exportación técnica en **GeoJSON** (RFC 7946) y **CSV UTF-8 con BOM** (delimitador `;` y encabezados con unidades explícitas `°` y `m`), además de gestión de capas de referencia GeoJSON y WMS.
  - Semilla inicial idempotente con proyecto de demostración (`proyecto-demo`, `EPSG:25830`, frentes `TR01`, `TR02`, `EST01`) y suite de pruebas automatizadas en `backend/tests/`.

- **Aplicación PWA de captura móvil offline-first (`frontend/`)**:
  - Flujo de captura rápida (< 15 s) de alto contraste para uso en campo (iOS Safari y Android Chrome): cámara/galería, frente/tramo con recuerdo local, PK, 4 estados táctiles y nota con soporte de dictado móvil.
  - Lectura de metadatos EXIF GPS en cliente (`exifr`) previa a la compresión inteligente (`<= 2048 px`, JPEG `0.82`) con opción de subir en resolución original y resolución de ubicación en 3 niveles (EXIF GPS -> Geolocation API -> marcado en minimapa / solo PK).
  - Persistencia local en IndexedDB (Dexie) y motor de sincronización secuencial con eventos `online` y `visibilitychange`, *backoff* exponencial, pausa segura en `401` y limpieza automática de `Blob` tras confirmación del servidor.
  - Panel administrativo para gestión de frentes/tramos y usuarios RBAC.

- **Visor GIS interactivo (`frontend/src/components/map/`, `MapPage.tsx`)**:
  - Mapa MapLibre GL JS con conmutación instantánea entre **Ortofoto PNOA (IGN)**, **Callejero (OSM)** e **Híbrido (PNOA + IGN Base Orto)**, escala métrica, agrupación (*clustering*) destacando incidencias y carga dinámica de capas de referencia GeoJSON y WMS.
  - Panel de filtros avanzados (frente, estado, inspector, fechas, búsqueda PK/nota), modal accesible de detalle con descarga autenticada de fotografía y bloque dual de coordenadas **WGS84 (`°`)** y **ETRS89 / UTM 30N (`m`)** con copiado individual.

### Corregido (validación en vivo y auditoría técnica)

- **Nginx no-root**: ajuste del patrón `pid /tmp/nginx.pid;` en `frontend/Dockerfile`, cambio a puerto interno no privilegiado `8080` en toda la pila y eliminación de `expires -1;` para evitar duplicación de la cabecera `Cache-Control` en artefactos PWA.
- **Validación de correo en dominios internos/demo**: sustitución de `pydantic.EmailStr` por validador sintáctico compatible con dominios `.local` (`admin@obra-demo.local`) en `LoginRequest`, `UserRead` y `UserCreate`.
- **Visor GIS (`/visor`)**: corrección del colapso de altura CSS (`flex-1` frente a altura calculada en `MapPage.tsx`), sustitución de la fuente de glifos `Open Sans Bold` (HTTP 404 en `demotiles.maplibre.org`) por `Noto Sans Regular` (HTTP 200 con CORS `*`) e inicialización de capas sobre `style.load` con redimensionado automático y captura visible de errores WebGL.
- **Compatibilidad PostGIS y pruebas**: apertura de `geom_utm` a SRID libre por proyecto (`srid=-1`), inversión de tipos geométricos a `Text().with_variant(Geometry(...), "postgresql")` para pruebas SQLite y endurecimiento de re-autenticación tras arranque offline.
