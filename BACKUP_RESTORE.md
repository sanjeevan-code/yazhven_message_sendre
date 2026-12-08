# LeadFlow Backup & Restore Guide

## Automated Backups
`infrastructure/scripts/backup-postgres.sh` creates timestamped gzipped SQL dumps (`leadflow-YYYYMMDD-HHMMSS.sql.gz`) with `chmod 600` permissions and prunes backups older than `RETENTION_DAYS` (default `14`).

Example daily cron (`02:00 UTC`):
```cron
0 2 * * * /path/to/leadflow/infrastructure/scripts/backup-postgres.sh >> /var/log/leadflow-backup.log 2>&1
```

## Manual Backup
```bash
./infrastructure/scripts/backup-postgres.sh
```

## Isolated Restore Testing (Safe — Never Overwrites Production)
```bash
./infrastructure/scripts/restore-postgres.sh /app/apps/api/backups/leadflow-YYYYMMDD-HHMMSS.sql.gz leadflow_restore_test
```
This creates an isolated database `leadflow_restore_test`, restores the dump, and prints table row counts (`Business`, `BusinessCategory`, `Campaign`) to verify integrity.
