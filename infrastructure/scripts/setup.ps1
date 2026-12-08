# LeadFlow Local Setup Helper (PowerShell)
if (-Not (Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
  Write-Host "Created .env from .env.example"
}

Write-Host "Starting PostgreSQL and Redis via Docker Compose..."
docker compose up -d

Write-Host "Generating Prisma client and pushing schema..."
npm run db:generate
npm run db:migrate
