# LeadFlow

**Internal Lead Generation, Business Discovery, and Outreach Automation Platform**  
Built for **Yazhven Technologies**.

LeadFlow allows team members to enter a place name (for example, `Hosur, Tamil Nadu`) and automatically discover available businesses across all supported commercial categories using free, permitted public data sources. Discovered records are cleaned, deduplicated, checked for website presence, scored, and stored in PostgreSQL for review in a clean SaaS dashboard.

---

## Technology Stack

- **Frontend:** React 19, Vite, TypeScript, Tailwind CSS, Lucide React, Recharts, Axios, React Router
- **Backend:** Node.js, Fastify 5, TypeScript, Zod, REST API (`/api/v1`)
- **Database:** PostgreSQL 16, Prisma ORM
- **Background Processing:** Redis 7, BullMQ
- **Tooling:** npm workspaces, ESLint, Prettier, Docker Compose

---

## Monorepo Architecture

```text
leadflow/
├── apps/
│   ├── web/              # React + Vite + Tailwind SaaS dashboard
│   ├── api/              # Fastify REST API + discovery services
│   └── worker/           # BullMQ background discovery worker
├── packages/
│   ├── database/         # Prisma schema & shared PrismaClient
│   ├── shared/           # Shared Zod schemas & TypeScript types
│   └── config/           # Base TypeScript configuration
├── infrastructure/
│   ├── docker/           # Postgres init SQL
│   └── scripts/          # Setup helper scripts
└── docs/                 # Architecture & operational notes
```

### Discovery Workflow

`Place Name → Geographic Identification (Nominatim) → Business Discovery (Overpass API / OSM / CSV) → Data Cleaning & Normalization → Deduplication → Website Identification → Lead Scoring → PostgreSQL Storage → Dashboard`

---

## Prerequisites

- **Node.js** `>= 20.0.0`
- **npm** `>= 10.0.0`
- **Docker & Docker Compose** (for PostgreSQL 16 and Redis 7)

---

## Installation & Setup

1. **Install dependencies from the monorepo root:**

   ```bash
   npm install
   ```

2. **Configure environment variables:**

   Copy `.env.example` to `.env`:

   ```bash
   cp .env.example .env
   ```

   Default values in `.env.example`:
   - `DATABASE_URL=postgresql://leadflow:leadflow_password@localhost:5432/leadflow?schema=public`
   - `REDIS_URL=redis://localhost:6379`
   - `PORT=4000`
   - `NODE_ENV=development`
   - `CORS_ORIGIN=http://localhost:5173`

3. **Start PostgreSQL and Redis via Docker Compose:**

   ```bash
   docker compose up -d
   ```

4. **Generate Prisma Client & run database migrations:**

   ```bash
   npm run db:generate
   npm run db:migrate
   ```

5. **Build workspace packages:**

   ```bash
   npm run build
   ```

---

## Development Commands

Run frontend (`apps/web`), backend (`apps/api`), and worker (`apps/worker`) concurrently:

```bash
npm run dev
```

Other root scripts:

- `npm run build` — Build all packages and apps
- `npm run typecheck` — Run TypeScript type checking across all workspaces
- `npm run lint` — Run ESLint across the monorepo
- `npm run format` — Format files with Prettier

---

## API Documentation (`/api/v1`)

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/v1/health` | Service health check (API, PostgreSQL, Redis) |
| `POST` | `/api/v1/discovery/search` | Queue a new place discovery job (`{ "placeName": "Hosur, Tamil Nadu" }`) |
| `GET` | `/api/v1/discovery/:id` | Poll real job progress, stage message, and discovered results |
| `POST` | `/api/v1/discovery/import-csv` | Import businesses from CSV content |
| `GET` | `/api/v1/businesses` | List businesses with search, category, `hasWebsite`, and pagination |
| `GET` | `/api/v1/businesses/:id` | Retrieve single business with raw `leadSources` |
| `GET` | `/api/v1/categories` | List normalized categories with counts and average lead scores |
| `GET` | `/api/v1/search-history` | List recent geographic discovery runs |

---

## Data Source Policy & Limitations

- LeadFlow queries **OpenStreetMap Nominatim** and **Overpass API** only, respecting rate limits (1 req/sec on Nominatim, bounded area queries on Overpass, and 24-hour search caching).
- Public OSM data does not cover every business in a given city; coverage depends on community mapping completeness.
- LeadFlow does **not** scrape third-party websites against their terms of service.

---

## Troubleshooting

- **API `/health` shows `database: disconnected` or `redis: disconnected`:**
  Verify `docker compose ps` shows both `leadflow-postgres` and `leadflow-redis` healthy, and check `DATABASE_URL` / `REDIS_URL` in `.env`.
- **Worker not processing jobs:**
  Ensure `apps/worker` is running (`npm run dev` starts it automatically) and Redis is reachable.
- **Prisma client errors after schema changes:**
  Run `npm run db:generate` and `npm run db:migrate`.
