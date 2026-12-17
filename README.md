# Seguimiento de Obra — PWA de Campo y Visor GIS

Plataforma web progresiva (PWA) y visor GIS de arquitectura abierta orientada a la captura, georreferenciación, consulta y explotación de inspecciones fotográficas de obra civil.

Diseñada para operar en campo con dispositivos móviles (**iOS** y **Android**) incluso en zonas sin cobertura de datos, combinando almacenamiento local persistente (**IndexedDB**), compresión inteligente con preservación de metadatos **EXIF**, transformación proyectiva automática entre **WGS84 (`EPSG:4326`)** y **ETRS89 / UTM huso 30N (`EPSG:25830`)** y visualización interactiva sobre ortofoto oficial **PNOA (IGN)** y callejero.

---

## 1. Arquitectura técnica

```text
                        ┌─────────────────────────────────────────┐
  Dispositivos móviles  │   Traefik (HTTPS / Let's Encrypt)       │
  (PWA iOS / Android) ──┼── o Cloudflare Tunnel (perfil opcional) │
  y Visor Escritorio    └────────────────────┬────────────────────┘
                                             │ HTTP interno (:8080)
                                             ▼
                        ┌─────────────────────────────────────────┐
                        │  frontend (Nginx 1.27 Alpine, no-root)  │
                        │  • SPA React + Vite + Workbox PWA       │
                        │  • Proxy /api/*  ──► backend:8000       │
                        │  • /internal-media/ (X-Accel-Redirect)  │
                        └──────────┬───────────────────┬──────────┘
                                   │                   │ :ro
                     HTTP interno  ▼                   ▼
                        ┌──────────────────────┐  ┌───────────────┐
                        │ backend (FastAPI)    │  │ volumen       │
                        │ • Python 3.12 no-root│─►│ media_data    │
                        │ • Alembic + pyproj   │  │ /data/media   │
                        │ • Pillow + piexif    │  └───────────────┘
                        └──────────┬───────────┘
                                   │ SQLAlchemy 2.0 / psycopg v3
                                   ▼
                        ┌─────────────────────────────────────────┐
                        │ db (PostgreSQL 16 + PostGIS 3.4 Alpine) │
                        │ • Geometrías EPSG:4326 y EPSG:25830     │
                        │ • Índices GIST, B-Tree y GIN (pg_trgm)  │
                        │ • Volumen persistente pgdata            │
                        └─────────────────────────────────────────┘
```

### Componentes y responsabilidades

| Servicio / Módulo | Tecnología principal | Responsabilidad |
|---|---|---|
| `frontend` | React + TypeScript + Vite + `vite-plugin-pwa` + MapLibre GL JS + Nginx 1.27 Alpine | Interfaz *mobile-first* de captura ágil (< 15 s), cola offline en IndexedDB (Dexie), visor GIS con ortofoto PNOA/OSM y capas GeoJSON/WMS, proxy inverso hacia la API y entrega eficiente de archivos protegidos vía `X-Accel-Redirect`. |
| `backend` | FastAPI + SQLAlchemy 2.0 + `psycopg` v3 + GeoAlchemy2 + Alembic + `pyproj` + Pillow | API REST `/api/v1`, autenticación JWT (Argon2id + cookie `HttpOnly` de refresco), control de roles (`inspector`, `jefe_unidad`, `admin`), transformación geodésica `EPSG:4326 <-> EPSG:25830`, extracción EXIF, generación de miniaturas WebP (`400 px`) y exportación GeoJSON/CSV. |
| `db` | PostgreSQL 16 + PostGIS 3.4 Alpine | Persistencia transaccional y espacial (`geom_wgs84`, `geom_utm`), auditoría de cambios y búsqueda textual con `pg_trgm`. |
| `cloudflared` *(opcional)* | `cloudflare/cloudflared` | Publicación HTTPS sin apertura de puertos entrantes mediante perfil Docker Compose `cloudflare`. |

### Seguridad y almacenamiento multimedia

- **Ejecución sin privilegios (`non-root`)**: tanto `backend` (`appuser`, UID `10001`) como `frontend` (`nginx`) ejecutan sus procesos sin permisos de `root`.
- **Base de datos aislada**: el puerto `5432` de PostgreSQL no se expone al host en ningún entorno.
- **Descarga autenticada de imágenes**: las rutas `/api/v1/inspections/{id}/photo` y `/thumb` validan el token JWT en FastAPI y delegan el envío del fichero estático a Nginx mediante la cabecera interna `X-Accel-Redirect: /internal-media/...` (bloque `location /internal-media/` marcado como `internal;`).
- **Estructura ordenada de ficheros en `/data/media`**:
  `<project_slug>/<front_slug>/<AAAA-MM>/<AAAA-MM-DD>_<HHMM>_<FrontCode>_<PK>_<ShortCode>.jpg` y miniaturas en subcarpeta `thumbs/..._thumb.webp`.

---

## 2. Requisitos previos

- **Docker Engine** `>= 24.0` y **Docker Compose v2** (`docker compose version`).
- **Dominio con HTTPS** en producción: obligatorio para que iOS Safari y Android Chrome habiliten **Service Worker (PWA)**, **Geolocalización GPS** y **Cámara**. En desarrollo local el navegador considera `http://localhost` contexto seguro.
- Para despliegue con Traefik: una instancia de Traefik operativa conectada a la red externa indicada en `TRAEFIK_NETWORK` (por defecto `traefik_public`).
- Para despliegue con Cloudflare Tunnel: un túnel creado en Cloudflare Zero Trust y su token (`CLOUDFLARE_TUNNEL_TOKEN`).

---

## 3. Arranque rápido en desarrollo local

1. **Crear el archivo de variables de entorno**:

   ```bash
   cp .env.example .env
   ```

   Edite `.env` para ajustar contraseñas locales y una clave `JWT_SECRET_KEY` aleatoria (al menos 32–64 caracteres). En desarrollo local con `http://localhost:8080`, mantenga `COOKIE_SECURE=false`.

2. **Construir y levantar la pila**:

   ```bash
   docker compose up -d --build
   ```

   Al arrancar, el contenedor `backend` espera a que PostGIS esté saludable (`pg_isready`), ejecuta automáticamente las migraciones `alembic upgrade head`, inicializa la semilla idempotente (usuario administrador y proyecto demo `proyecto-demo` con frentes `TR01`, `TR02`, `EST01` si `AUTO_SEED_ON_STARTUP=true`) y arranca Uvicorn en el puerto interno `8000`.

3. **Verificar el estado de los servicios**:

   ```bash
   docker compose ps
   curl -fsS http://localhost:8080/api/v1/health
   ```

   Respuesta esperada: `{"status":"ok","database":"ok"}`.

4. **Acceso a la aplicación**:
   - Aplicación PWA y Visor GIS: `http://localhost:8080` (configurable mediante `APP_HTTP_PORT`).
   - Documentación OpenAPI (entorno de desarrollo): `http://localhost:8080/api/v1/docs` (si está habilitada en FastAPI).
   - Credenciales iniciales demo: las definidas en `SEED_ADMIN_EMAIL` y `SEED_ADMIN_PASSWORD` dentro de `.env`.

### Ejecución de pruebas automatizadas del backend

La imagen runtime de `backend/Dockerfile` omite deliberadamente las dependencias de prueba (`[dev]`) y la carpeta `tests/` para mantener una superficie de ataque mínima en producción. Para ejecutar la suite de `pytest` localmente:

```bash
cd backend
python -m venv .venv
source .venv/bin/activate   # En Windows PowerShell: .\.venv\Scripts\Activate.ps1
pip install -e ".[dev]"
pytest
```

---

## 4. Despliegue en producción

Antes de publicar en producción, configure `.env` con valores endurecidos:

```bash
# Generar clave JWT robusta (64 caracteres hexadecimales)
openssl rand -hex 32
```

Revise obligatoriamente estas variables en `.env`:

- `APP_ENV=production`
- `POSTGRES_PASSWORD` y `DATABASE_URL` con contraseña robusta y sincronizada
- `JWT_SECRET_KEY` aleatoria de al menos 64 caracteres
- `COOKIE_SECURE=true`
- `CORS_ORIGINS=https://obra.ejemplo.com` (sustituir por el dominio real)
- `USE_X_ACCEL_REDIRECT=true`
- `SEED_ADMIN_PASSWORD` robusta (y tras crear los usuarios reales, puede pasar `AUTO_SEED_ON_STARTUP=false`)

### Opción A (por defecto): Reverse Proxy Traefik con HTTPS automático

1. Verifique que la red externa de Traefik existe en el servidor:

   ```bash
   docker network inspect traefik_public >/dev/null 2>&1 || docker network create traefik_public
   ```

2. Configure en `.env`:

   ```dotenv
   APP_DOMAIN=obra.ejemplo.com
   TRAEFIK_CERTRESOLVER=letsencrypt
   TRAEFIK_NETWORK=traefik_public
   TRAEFIK_ENTRYPOINT_WEBSECURE=websecure
   ```

3. Despliegue la pila combinando el archivo base y el override de producción:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
   ```

   `docker-compose.prod.yml` elimina el puerto directo del host en `frontend` (`ports: !reset []`), mantiene `db` y `backend` únicamente en la red `internal`, aplica límites de CPU/RAM, rotación de logs y política `no-new-privileges:true`.

### Opción B (alternativa): Cloudflare Tunnel (sin abrir puertos entrantes)

Ideal para servidores internos o despliegues detrás de CGNAT/firewall corporativo.

1. Cree un túnel en **Cloudflare Zero Trust -> Networks -> Tunnels** y configure un **Public Hostname**:
   - **Domain**: `obra.ejemplo.com`
   - **Service**: `HTTP` -> `frontend:8080`
2. Pegue el token en `.env`:

   ```dotenv
   CLOUDFLARE_TUNNEL_TOKEN=eyJhIjoi...
   ```

3. Asegúrese de que la red declarada en `TRAEFIK_NETWORK` existe (aunque no use Traefik, Docker Compose valida las redes externas declaradas):

   ```bash
   docker network inspect traefik_public >/dev/null 2>&1 || docker network create traefik_public
   ```

4. Arranque con el perfil `cloudflare`:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile cloudflare up -d --build
   ```

---

## 5. Operación en campo (iOS y Android)

### Instalación como PWA en el dispositivo móvil

- **iOS (Safari)**: abrir la URL HTTPS en Safari -> pulsar **Compartir** -> **Añadir a pantalla de inicio** -> abrir siempre desde el icono instalado.
- **Android (Chrome / Edge)**: abrir la URL HTTPS -> aceptar el aviso **Instalar aplicación** (o menú `⋮` -> **Instalar aplicación**).

### Permisos recomendados en el teléfono

- **Cámara**: permitir para la app/navegador.
- **Ubicación (Precisión exacta)**: activar permisos de ubicación para Safari/Chrome y para la app de Cámara del teléfono (así las fotografías conservan etiquetas EXIF GPS nativas).

### Flujo de captura rápida y trabajo sin cobertura

1. **Captura en 4 pasos (< 15 s)**: fotografía (cámara o galería) -> Frente/Tramo (recuerda el último usado) + PK opcional -> Estado (`Incidencia`, `Avance`, `Control de Calidad`, `Pendiente`) -> Nota (compatible con dictado por voz nativo).
2. **Resolución de ubicación en 3 niveles**:
   - Nivel 1: coordenadas **EXIF GPS** leídas de la fotografía *antes* de comprimirla.
   - Nivel 2: geolocalización del navegador (`navigator.geolocation`, alta precisión).
   - Nivel 3: marcado manual sobre el minimapa o registro únicamente por PK (`pk_only`).
3. **Compresión inteligente**: por defecto redimensiona a `<= 2048 px` en JPEG (`0.82`) para subir rápido con señal débil; dispone de conmutador para subir la fotografía en resolución original cuando se requiera detalle de fisuras o documentación fotogramétrica.
4. **Cola offline (IndexedDB)**: cada inspección se persiste primero en local con un `client_uuid` único (idempotencia garantizada ante reintentos). Al recuperar conexión —o al volver a abrir la app en iOS (`visibilitychange`)— la cola sincroniza secuencialmente de forma automática o mediante el botón manual de sincronización.

---

## 6. Copias de seguridad y restauración

El script [`deploy/scripts/backup_db.sh`](deploy/scripts/backup_db.sh) realiza volcados consistentes de PostGIS en formato binario comprimido (`pg_dump --format=custom`), genera su huella `SHA-256` y aplica retención automática (`BACKUP_RETENTION_DAYS`, por defecto `30` días).

### Ejecución manual

```bash
chmod +x deploy/scripts/backup_db.sh

# Copia solo de la base de datos PostGIS
./deploy/scripts/backup_db.sh

# Copia conjunta de base de datos + archivo fotográfico (/data/media)
./deploy/scripts/backup_db.sh --with-media
```

### Programación diaria recomendada (`crontab`)

```cron
# Todos los días a las 03:15 (BD PostGIS) y domingos con fotografías
15 3 * * 1-6 /ruta/a/seguimiento-de-obra/deploy/scripts/backup_db.sh >> /var/log/seguimiento_backup.log 2>&1
15 3 * * 0   /ruta/a/seguimiento-de-obra/deploy/scripts/backup_db.sh --with-media >> /var/log/seguimiento_backup.log 2>&1
```

### Restauración de una copia de seguridad

```bash
# 1. Verificar integridad del volcado
sha256sum -c backups/db_seguimiento_obra_AAAAMMDD_HHMMSS.dump.sha256

# 2. Detener backend para evitar conexiones activas durante la restauración
docker compose stop backend

# 3. Restaurar en PostgreSQL/PostGIS
source .env
docker compose exec -T db pg_restore \
  -U "${POSTGRES_USER}" \
  -d "${POSTGRES_DB}" \
  --clean --if-exists --no-owner --no-acl \
  < backups/db_seguimiento_obra_AAAAMMDD_HHMMSS.dump

# 4. Arrancar de nuevo el backend (aplica migraciones si hubiera versiones nuevas)
docker compose start backend
```

---

## 7. Checklist de pruebas de campo antes de puesta en marcha

- [ ] **HTTPS y PWA**: comprobar candado TLS válido, registro limpio del Service Worker (`sw.js` sin caché en red) e instalación en pantalla de inicio en al menos un dispositivo iOS y uno Android.
- [ ] **Autenticación y roles**: verificar inicio de sesión, renovación automática de sesión al caducar el *access token* y separación de permisos entre `inspector`, `jefe_unidad` y `admin`.
- [ ] **Captura con EXIF GPS**: realizar una foto en exterior y verificar en el detalle del visor que coinciden las coordenadas **WGS84 (`EPSG:4326`)** y **ETRS89 / UTM 30N (`EPSG:25830`)** con una precisión esperada (diferencia `< 5 m` respecto a referencia GPS).
- [ ] **Modo avión (offline)**: activar modo avión en el móvil, registrar 3 inspecciones (cámara y galería), comprobar que aparecen en la cola pendiente, desactivar modo avión y verificar que suben sin duplicados (`client_uuid`) y se limpian de la cola local.
- [ ] **Visor GIS y capas**: comprobar conmutación **Ortofoto PNOA / Callejero**, agrupación (*clustering*) de puntos, filtros por frente/estado/fecha/PK y carga de una capa de referencia `.geojson` o WMS.
- [ ] **Descarga protegida (`X-Accel-Redirect`)**: verificar que las fotografías y miniaturas cargan correctamente dentro de la app autenticada y devuelven `404`/`403` si se intenta acceder directamente a `/internal-media/...` sin sesión.
- [ ] **Exportación técnica**: descargar **GeoJSON** y **CSV** (UTF-8 con BOM y delimitador `;`) desde el visor, abrir el GeoJSON en QGIS verificando CRS y abrir el CSV en Excel comprobando encabezados con unidades (`m`, `°`) y acentos correctos.
- [ ] **Copia de seguridad y restauración**: ejecutar `./deploy/scripts/backup_db.sh --with-media` y comprobar creación de `.dump`, `.tar.gz` y `.sha256`.

---

## 8. Control de versiones (GitHub) y CI/CD

### Ubicación recomendada del repositorio local

Se recomienda mantener el clon de trabajo Git **fuera de carpetas sincronizadas en la nube** como OneDrive (por ejemplo, en `C:\Dev\seguimiento-de-obra`), ya que los clientes de sincronización pueden bloquear archivos internos de `.git/`, corromper índices y duplicar objetos temporales durante cambios de rama o compilaciones Docker.

### Flujo de ramas y lanzamientos

- **`main`**: rama principal protegida; siempre desplegable y validada por CI.
- **Ramas de trabajo (`feat/*`, `fix/*`, `chore/*`)**: todo cambio entra mediante *Pull Request* hacia `main` con comprobaciones en verde.
- **Versionado semántico**: etiquetar cada versión estable en `main` con `vX.Y.Z` (ej. `v1.0.0`) y registrar los cambios en [`CHANGELOG.md`](CHANGELOG.md).

### Pipeline automático (GitHub Actions)

El flujo [`.github/workflows/ci.yml`](.github/workflows/ci.yml) se ejecuta en cada `push` a `main`, en cada `pull_request` hacia `main` y bajo demanda (`workflow_dispatch`) con permisos mínimos (`contents: read`):

1. **`backend-tests`**: instala el backend con extras `[dev]` en Python 3.12, ejecuta `ruff check` y pasa la suite `pytest -v`.
2. **`frontend-build`**: instala dependencias en Node 22, verifica tipos estrictos (`npx tsc --noEmit`) y compila el bundle PWA (`npm run build`).
3. **`docker-validate`**: valida la sintaxis de `docker-compose.yml`, `docker-compose.prod.yml` y el perfil `cloudflare` (`docker compose config -q`), y comprueba la construcción completa de `backend/Dockerfile` y `frontend/Dockerfile` (`push: false`).

### Comandos para el primer `push` a GitHub

Desde la copia local fuera de OneDrive (verificando previamente que `.env` figura en `.gitignore` y nunca se versiona):

```bash
cd C:\Dev\seguimiento-de-obra

git init -b main
git status                       # Confirmar que .env NO aparece en archivos sin seguimiento
git add .
git commit -m "chore: versión inicial v1.0.0 (PWA, Visor GIS, FastAPI/PostGIS y Docker)"
git tag -a v1.0.0 -m "Versión inicial 1.0.0"

git remote add origin https://github.com/<usuario-u-organizacion>/seguimiento-de-obra.git
git push -u origin main
git push origin v1.0.0
```

