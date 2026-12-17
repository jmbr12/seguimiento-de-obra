#!/usr/bin/env bash
# ==============================================================================
# Script de copia de seguridad — Seguimiento de Obra (PostgreSQL/PostGIS + Media)
#
# Uso:
#   ./deploy/scripts/backup_db.sh                # Solo base de datos PostGIS (.dump)
#   ./deploy/scripts/backup_db.sh --with-media   # Base de datos + archivo multimedia (.tar.gz)
#
# Restauración rápida de la base de datos:
#   docker compose exec -T db pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
#       --clean --if-exists --no-owner --no-acl < backups/db_seguimiento_obra_AAAAMMDD_HHMMSS.dump
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
ENV_FILE="${ENV_FILE:-${PROJECT_ROOT}/.env}"

if [[ -f "${ENV_FILE}" ]]; then
    set -a
    # shellcheck disable=SC1090
    source "${ENV_FILE}"
    set +a
fi

POSTGRES_DB="${POSTGRES_DB:-seguimiento_obra}"
POSTGRES_USER="${POSTGRES_USER:-seguimiento}"
BACKUP_DIR="${BACKUP_DIR:-${PROJECT_ROOT}/backups}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
COMPOSE_CMD="${COMPOSE_CMD:-docker compose}"
INCLUDE_MEDIA=false

for arg in "$@"; do
    case "${arg}" in
        --with-media)
            INCLUDE_MEDIA=true
            ;;
        -h|--help)
            echo "Uso: $0 [--with-media]"
            echo "  --with-media  Incluye un archivo tar.gz con las fotografías de /data/media."
            exit 0
            ;;
        *)
            echo "[ERROR] Argumento no reconocido: ${arg}" >&2
            exit 1
            ;;
    esac
done

# Resuelve rutas relativas de BACKUP_DIR respecto a la raíz del proyecto
if [[ "${BACKUP_DIR}" != /* ]]; then
    BACKUP_DIR="${PROJECT_ROOT}/${BACKUP_DIR#./}"
fi

mkdir -p "${BACKUP_DIR}"

TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
DB_DUMP_FILE="${BACKUP_DIR}/db_${POSTGRES_DB}_${TIMESTAMP}.dump"
DB_TMP_FILE="${DB_DUMP_FILE}.tmp"

log() {
    printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

cleanup() {
    rm -f "${DB_TMP_FILE}"
}
trap cleanup EXIT

cd "${PROJECT_ROOT}"

log "Iniciando copia de seguridad de PostGIS (BD: ${POSTGRES_DB}, usuario: ${POSTGRES_USER})..."

# Comprueba que el servicio db está operativo antes de volcar
if ! ${COMPOSE_CMD} exec -T db pg_isready -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" >/dev/null 2>&1; then
    echo "[ERROR] El servicio 'db' no responde a pg_isready. Verifique que la pila está arrancada." >&2
    exit 1
fi

# Volcado en formato binario comprimido (óptimo para PostGIS y pg_restore)
${COMPOSE_CMD} exec -T db pg_dump \
    --format=custom \
    --compress=9 \
    --no-owner \
    --no-acl \
    -U "${POSTGRES_USER}" \
    "${POSTGRES_DB}" > "${DB_TMP_FILE}"

if [[ ! -s "${DB_TMP_FILE}" ]]; then
    echo "[ERROR] El archivo de volcado resultó vacío; se cancela la operación." >&2
    exit 1
fi

mv "${DB_TMP_FILE}" "${DB_DUMP_FILE}"
chmod 600 "${DB_DUMP_FILE}"

if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "${DB_DUMP_FILE}" > "${DB_DUMP_FILE}.sha256"
    chmod 600 "${DB_DUMP_FILE}.sha256"
fi

DB_SIZE="$(du -h "${DB_DUMP_FILE}" | cut -f1)"
log "Volcado de base de datos completado: ${DB_DUMP_FILE} (${DB_SIZE})."

if [[ "${INCLUDE_MEDIA}" == "true" ]]; then
    MEDIA_ARCHIVE="${BACKUP_DIR}/media_${POSTGRES_DB}_${TIMESTAMP}.tar.gz"
    log "Empaquetando archivo multimedia desde el volumen /data/media..."
    ${COMPOSE_CMD} exec -T backend tar -czf - -C /data media > "${MEDIA_ARCHIVE}"
    chmod 600 "${MEDIA_ARCHIVE}"
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "${MEDIA_ARCHIVE}" > "${MEDIA_ARCHIVE}.sha256"
        chmod 600 "${MEDIA_ARCHIVE}.sha256"
    fi
    MEDIA_SIZE="$(du -h "${MEDIA_ARCHIVE}" | cut -f1)"
    log "Copia multimedia completada: ${MEDIA_ARCHIVE} (${MEDIA_SIZE})."
fi

# Política de retención: elimina copias más antiguas que BACKUP_RETENTION_DAYS días
if [[ "${BACKUP_RETENTION_DAYS}" =~ ^[0-9]+$ ]] && [[ "${BACKUP_RETENTION_DAYS}" -gt 0 ]]; then
    log "Aplicando retención de ${BACKUP_RETENTION_DAYS} días en ${BACKUP_DIR}..."
    find "${BACKUP_DIR}" -maxdepth 1 -type f \
        \( -name "db_${POSTGRES_DB}_*.dump" -o -name "db_${POSTGRES_DB}_*.dump.sha256" \
           -o -name "media_${POSTGRES_DB}_*.tar.gz" -o -name "media_${POSTGRES_DB}_*.tar.gz.sha256" \) \
        -mtime "+${BACKUP_RETENTION_DAYS}" -delete
fi

log "Proceso de copia de seguridad finalizado correctamente."
