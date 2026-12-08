# LeadFlow Production Deployment Guide

## Server Requirements
- Linux VPS / VM (Ubuntu 22.04+ recommended), 2+ vCPU, 4 GB+ RAM, 20 GB+ SSD
- Docker Engine 24+ and Docker Compose v2
- Domain DNS A record pointing to the server IP (ports 80 and 443 open)

## Environment Setup
1. Copy `.env.production.example` to `.env.production` and fill in strong random values for:
   - `POSTGRES_PASSWORD`, `REDIS_PASSWORD`
   - `AUTH_SECRET`, `ENCRYPTION_KEY`, `ADMIN_ACTION_TOKEN`
   - `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `USER_EMAIL`, `USER_PASSWORD`
   - `CORS_ORIGIN=https://<your-domain>`
2. Set `DOMAIN_NAME=<your-domain>` in your shell or `.env` for Nginx.

## Build & Start Production Stack
```bash
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml up -d postgres redis
docker compose -f docker-compose.prod.yml run --rm api npx prisma migrate deploy --schema=packages/database/prisma/schema.prisma
docker compose -f docker-compose.prod.yml up -d
```

## HTTPS with Let's Encrypt
```bash
docker run --rm -v $(pwd)/infrastructure/certbot/conf:/etc/letsencrypt \
  -v $(pwd)/infrastructure/certbot/www:/var/www/certbot \
  certbot/certbot certonly --webroot -w /var/www/certbot \
  -d <your-domain> --email <admin-email> --agree-tos --no-eff-email
docker compose -f docker-compose.prod.yml restart nginx
```

## Rollback Procedure
1. Stop `api` and `worker`: `docker compose -f docker-compose.prod.yml stop api worker`
2. Restore the previous image tag or git commit and rebuild.
3. If needed, restore the pre-deployment PostgreSQL backup (see `BACKUP_RESTORE.md`).
4. Start services: `docker compose -f docker-compose.prod.yml up -d`
