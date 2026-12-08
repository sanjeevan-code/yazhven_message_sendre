# LeadFlow Monitoring & Troubleshooting

## Health Endpoints
- `GET /api/v1/health` (public): Returns `ok` or `degraded` with PostgreSQL and Redis connectivity.
- `GET /api/v1/health/system` (`ADMIN` Bearer token required): Returns `overallStatus` (`healthy | warning | critical`), BullMQ queue counts (`waiting`, `active`, `failed`, `delayed`), failed discovery/campaign counts, WhatsApp account status summary, and last backup metadata.

## Request Correlation & Logging
- Every API response includes `X-Request-Id` for tracing requests across logs.
- Sensitive headers (`authorization`, `x-admin-token`) are redacted from Pino logs.

## Troubleshooting
- **Critical status**: Check `docker compose -f docker-compose.prod.yml ps` and `logs postgres redis`.
- **Warning status (failed jobs)**: Inspect queue metrics in Settings → System Health & Worker Monitoring and worker logs (`docker compose -f docker-compose.prod.yml logs worker`).
