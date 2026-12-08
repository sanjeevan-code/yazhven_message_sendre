#!/usr/bin/env bash
set -euo pipefail

# Isolated PostgreSQL Restore & Verification Script
if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <backup-file.sql.gz> [target-db-name]" >&2
  exit 1
fi

BACKUP_FILE="$1"
TARGET_DB="${2:-leadflow_restore_test}"
CONTAINER_NAME="${PG_CONTAINER:-leadflow-postgres-prod}"
PG_USER="${POSTGRES_USER:-leadflow}"

if [ ! -f "$BACKUP_FILE" ]; then
  echo "[Restore] ERROR: Backup file not found: $BACKUP_FILE" >&2
  exit 1
fi

echo "[Restore] Creating isolated target database '${TARGET_DB}'..."
docker exec "$CONTAINER_NAME" psql -U "$PG_USER" -d postgres -c "DROP DATABASE IF EXISTS \"${TARGET_DB}\";"
docker exec "$CONTAINER_NAME" psql -U "$PG_USER" -d postgres -c "CREATE DATABASE \"${TARGET_DB}\";"

echo "[Restore] Restoring ${BACKUP_FILE} into '${TARGET_DB}'..."
gunzip -c "$BACKUP_FILE" | docker exec -i "$CONTAINER_NAME" psql -U "$PG_USER" -d "$TARGET_DB" > /dev/null

echo "[Restore] Verifying restored record counts..."
docker exec "$CONTAINER_NAME" psql -U "$PG_USER" -d "$TARGET_DB" -c \
  "SELECT (SELECT count(*) FROM \"Business\") AS businesses, (SELECT count(*) FROM \"BusinessCategory\") AS categories, (SELECT count(*) FROM \"Campaign\") AS campaigns;"

echo "[Restore] Isolated restore verification succeeded."
