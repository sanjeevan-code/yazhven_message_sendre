# LeadFlow Transformation Audit & Architecture Plan

See the full audit report generated during Phase 1 for ColdPulse + PitchMap → LeadFlow.

- **ColdPulse Source Audited:** `https://github.com/sanjeevan-code/ColdPulse.git` (Fastify 5, Prisma/SQLite, React 19, Vite, Watobot/Mock WhatsApp provider, `CampaignWorker`, `csv-parse`, `libphonenumber-js`, template engine).
- **PitchMap Reference:** Publicly indexed documentation only (location-first search, map/list hybrid view, AI-assisted introductions); internal source code is not publicly accessible.
- **Next Step:** Begin **Phase 2** (extend `packages/database/prisma/schema.prisma` to the full 18-model PostgreSQL schema and port ColdPulse's `phone`, `template`, and `watobot` modules into `apps/api` and `apps/worker`).
