#!/usr/bin/env bash
set -euo pipefail

# Automated PostgreSQL Backup Script (never logs credentials)
BACKUP_DIR="${BACKUP_DIR:-/app/apps/api/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
CONTAINER_NAME="${PG_CONTAINER:-leadflow-postgres-prod}"
PG_USER="${POSTGRES_USER:-leadflow}"
PG_DB="${POSTGRES_DB:-leadflow}"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

TIMESTAMP="$(date -u +%Y%m%d-%H%M%S)"
BACKUP_FILE="${BACKUP_DIR}/leadflow-${TIMESTAMP}.sql.gz"

echo "[Backup] Starting PostgreSQL backup at ${TIMESTAMP}..."
if docker exec "$CONTAINER_NAME" pg_dump -U "$PG_USER" -d "$PG_DB" --no-owner --no-acl | gzip > "$BACKUP_FILE"; then
  chmod 600 "$BACKUP_FILE"
  SIZE_BYTES="$(wc -c < "$BACKUP_FILE")"
  echo "[Backup] Success: ${BACKUP_FILE} (${SIZE_BYTES} bytes)"
else
  echo "[Backup] ERROR: pg_dump failed" >&2
  rm -f "$BACKUP_FILE"
  exit 1
fi

# Enforce retention policy
find "$BACKUP_DIR" -name "leadflow-*.sql.gz" -type f -mtime +"$RETENTION_DAYS" -delete
echo "[Backup] Retention cleanup complete (>${RETENTION_DAYS} days removed)."
