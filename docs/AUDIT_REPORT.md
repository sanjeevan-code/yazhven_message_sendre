# LeadFlow — Read-Only System Audit Report

**Audit Date:** 2026-12-08  
**Environment:** Windows, Node `v24.19.0`, npm `11.17.0`  
**Docker Status:** Docker Desktop daemon not running during this audit (`open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified`), so live PostgreSQL/Redis runtime checks are marked `UNVERIFIED`.

---

## A. Architecture Summary

LeadFlow is a TypeScript npm-workspaces monorepo (`apps/web`, `apps/api`, `apps/worker`, `packages/database`, `packages/shared`, `packages/config`).  
- **Frontend (`apps/web`):** React + Vite SPA (`vite build` produces `dist/assets/index-*.js` at `1,105.12 kB`), communicating with `/api/v1` via Axios.  
- **API (`apps/api`):** Fastify server registering modular route plugins under `/api/v1` (`auth`, `health`, `discovery`, `businesses`, `categories`, `search-history`, `templates`, `campaigns`, `ai`, `intelligence`, `outreach-drafts`, `media`, `whatsapp`, `self-hosted-whatsapp`, `consent`, `admin-data`, `dashboard`, `website-audits`, `enrichment`).  
- **Worker (`apps/worker`):** BullMQ worker process (`apps/worker/src/worker.ts`) listening on `leadflow-discovery`, `leadflow-enrichment`, `leadflow-ai-analysis`, `leadflow-outreach-draft`, `leadflow-followup`, `leadflow-campaign-send`, `leadflow-self-hosted-wa`, `leadflow-website-audit`, and `leadflow-smart-enrichment`.  
- **Database & Cache:** PostgreSQL 16 via Prisma (`packages/database/prisma/schema.prisma`) and Redis 7 (`ioredis` + `bullmq`).  
- **WhatsApp:** Dual-mode: Meta Cloud API (`meta-cloud.provider.ts`) / Mock (`mock.provider.ts`), plus an experimental Baileys linked-device adapter (`baileys-linked.transport.ts` + `experimental-linked.adapter.ts`) gated by `EXPERIMENTAL_WA_ENABLED`.

---

## B. Status Table

| Module | Status | Evidence |
| --- | --- | --- |
| Build & Typecheck (all 5 workspaces) | **WORKS** | `npm run build` & `npm run typecheck` exited `0` |
| Lint (`eslint .`) | **WORKS** | `0` errors, `1` pre-existing warning (`MediaLibraryPage.tsx:26`) |
| Automated API Tests (`vitest`) | **WORKS** | `20` test files, `96` tests passed (mocked DB/Redis/transports) |
| Live Docker / PostgreSQL / Redis | **UNVERIFIED** | Docker Desktop daemon not running during audit |
| Discovery (Geocode + Overpass) | **PARTIAL** | Code complete; live Nominatim/Overpass depends on external network & spelling (`Coimbatore` vs `koyamuthur`) |
| Cleaning + Dedup + Scoring | **WORKS** | `leadScore` and `dataQualityScore` kept separate; raw records preserved |
| Categories & Common Campaign Settings | **WORKS** | `GET /api/v1/categories` returns `averageDataQualityScore`; carries into WhatsApp page |
| Consent & Suppression | **WORKS** | Enforced server-side in `businesses.routes.ts`, `consent.routes.ts`, `self-hosted-whatsapp.routes.ts` |
| Campaigns + CampaignLead | **WORKS** | Pause/resume/cancel/export tested in `p1-reliability-crm-dashboard.test.ts` |
| WhatsApp (Self-Hosted Baileys) | **PARTIAL** | Per-account serialization & media MIME validation added; `messages.update` receipts & `onWhatsApp()` missing; live send `UNVERIFIED` |
| CRM Pipeline & Follow-ups | **WORKS** | Stage updates, notes, follow-ups, timeline tested in `p1-reliability-crm-dashboard.test.ts` |
| Dashboard | **WORKS** | Metrics queried from Prisma; tested in `p1-reliability-crm-dashboard.test.ts` |
| Media Library | **WORKS** | Upload, MIME/signature validation, size limit, auth-protected |
| Data Management (Export/Delete/Backup) | **WORKS** | Admin-only safeguards, confirmation phrase, CSV/JSON export tested |
| P6.1 Website Auditor & P6.2 Enrichment | **WORKS** | BullMQ queues/workers, SSRF protection, and unit tests passing |

---

## C. Complete Error List

1. **ID:** `ERR-001` | **Severity:** P1 Major  
   - **Location:** `apps/web/src/pages/MediaLibraryPage.tsx:26`  
   - **Exact Text:** `warning Fast refresh only works when a file only exports components. Use a new file to share constants or functions between components react-refresh/only-export-components`  
   - **Confirmed By:** `npm run lint`  
   - **Suspected Cause:** `MediaAssetRecord` / helper constant exported from a `.tsx` component file.  
   - **Suggested Fix:** Move shared types/constants to `apps/web/src/types/media.ts`.

2. **ID:** `ERR-002` | **Severity:** P2 Minor  
   - **Location:** `apps/web` Vite build output  
   - **Exact Text:** `dist/assets/index-vdBeupmQ.js 1,105.12 kB │ gzip: 321.27 kB (!) Some chunks are larger than 500 kB after minification.`  
   - **Confirmed By:** `npm run build -w @leadflow/web`  
   - **Suspected Cause:** All pages imported eagerly in router.  
   - **Suggested Fix:** Use `React.lazy` + `Suspense` for route-level code splitting.

3. **ID:** `ERR-003` | **Severity:** P1 Major  
   - **Location:** `apps/api/src/services/messaging/whatsapp/baileys-linked.transport.ts`  
   - **Exact Text:** No `messages.update` listener or `sock.onWhatsApp()` check found (`Select-String` returned 0 matches).  
   - **Confirmed By:** `Select-String -Path "apps/api/src/services/messaging/whatsapp/*.ts" -Pattern "messages\.update|onWhatsApp"`  
   - **Suspected Cause:** Baileys delivery/read receipt webhook/event listener was not implemented.  
   - **Suggested Fix:** Attach `sock.ev.on("messages.update", ...)` to update `Message.status` (`DELIVERED` / `READ`) and optionally call `sock.onWhatsApp(jid)` before sending.

---

## D. WhatsApp Root-Cause Analysis (Step 4)

1. **Multi-Process Socket Split (`apps/api` vs `apps/worker`):** `BaileysLinkedTransport.sockets` is an in-memory `Map<string, WASocket>`. `apps/api` creates the socket during `/connect`, while `apps/worker` has a separate `ExperimentalLinkedDeviceAdapter` instance with an empty `sockets` Map, requiring `initiateSession(accountId, sessionJson)` on first send.
2. **Missing Receipt & Number Verification:** `messages.update` (`DELIVERED`/`READ`) and `onWhatsApp()` are not wired in `baileys-linked.transport.ts`.
3. **Safeguards Present:** Per-account sequential `withAccountSession` promise chain, `/^\d{7,15}@s\.whatsapp\.net$/` JID validation, 16 MB media limit + MIME mapping (`.jpg`, `.jpeg`, `.png`, `.webp`, `.mp4`, `.pdf`), `AMBIGUOUS_TIMEOUT` no-retry guard, and server-side `whatsappOptIn` + `Suppression` checks.

---

## E. Security Findings

- **Auth & RBAC:** `requireAuth` is applied to `campaigns`, `consent`, `enrichment`, `website-audits`, `self-hosted-whatsapp`, `businesses` CRM/opt-in, `media`, and `ai/qualify-opportunity`. `requireRole("ADMIN")` is enforced on `/health/system` and `/admin/*` destructive routes.
- **Dev Defaults:** `apps/api/src/config/env.ts:57-64` provides development fallbacks for `ENCRYPTION_KEY`, `AUTH_SECRET`, `ADMIN_PASSWORD`, and `USER_PASSWORD` — must be overridden in production.
- **SSRF:** `website-audit.service.ts` and `smart-enrichment.service.ts` block private/reserved/link-local IPs, `localhost`, and DNS rebinding, with manual redirect validation.

---

## F. Gaps Between Plan and Code

- `messages.update` delivery/read receipt persistence for Baileys.
- `sock.onWhatsApp()` pre-send number existence check.
- P6.3+ (Opportunity Radar, AI Sales Assistant, Automated Follow-up Planner, Sales Insights) — not yet started.

---

## G. Recommended Fix Order

1. Start Docker Desktop (`docker compose up -d postgres redis`) and verify live `apps/api` + `apps/worker` + `apps/web` end-to-end.
2. Add `messages.update` receipt listener and `onWhatsApp()` check in `baileys-linked.transport.ts`.
3. Extract non-component exports from `MediaLibraryPage.tsx` and add route-level `React.lazy` splitting.

---

## H. Questions Before Fixing

1. Should we proceed with adding `messages.update` receipt tracking and `onWhatsApp()` to `baileys-linked.transport.ts`?
2. After verifying live WhatsApp sending with Docker running, would you like to start **P6.3 — Opportunity Radar**?
