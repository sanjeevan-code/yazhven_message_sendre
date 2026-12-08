# LeadFlow Production Readiness Checklist

- [ ] `.env.production` created with unique 32+ byte `AUTH_SECRET`, `ENCRYPTION_KEY`, and `ADMIN_ACTION_TOKEN`
- [ ] `POSTGRES_PASSWORD` and `REDIS_PASSWORD` set; Postgres (`5432`) and Redis (`6379`) NOT exposed publicly
- [ ] `EXPERIMENTAL_WA_ENABLED=false` unless explicitly approved for controlled testing
- [ ] `CORS_ORIGIN` restricted to production HTTPS domain
- [ ] TLS certificate issued via Let's Encrypt and HTTP→HTTPS redirect verified
- [ ] `prisma migrate deploy` applied cleanly
- [ ] Automated daily cron configured for `infrastructure/scripts/backup-postgres.sh`
- [ ] Isolated restore test passed using `infrastructure/scripts/restore-postgres.sh`
- [ ] `GET /api/v1/health` returns `status: ok` and `GET /api/v1/health/system` (ADMIN) reports `healthy`
