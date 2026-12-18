# TrainerPulse

**Training Operations & Calibration Hub** — a centralized dashboard for a VA training team: daily calibration, trainee tracking, coaching logs and action plans, issue flagging, task delegation and scheduling, YTD / end-of-year reporting, and two-way sync with the Company / Trainee Portal.

Design philosophy: **Pulse → Drill Down → Act → Report → Sync.**

## Quick start

Requires **Node.js 22.13+** (uses the built-in `node:sqlite` module — no native build step).

```bash
npm install
npm run dev
```

Open http://localhost:5173. The API runs on port 3001 and the SQLite database is created and seeded with sample data on first start (`data/trainerpulse.db`).

Production:

```bash
npm run build
npm start
```

Then open http://localhost:3001 (the API server also serves the built client).

Reset the database back to fresh sample data (dates are generated relative to today, so "today" and "tomorrow" are always populated):

```bash
npm run seed:reset
```

## Modules

| Sidebar item | What it does |
| --- | --- |
| **Home** | Daily Pulse Board (What's New / What's Up / What's for Tomorrow, with auto-pulled items), attendance snapshot, At-Risk / Spotlight VAs, urgent directives |
| **Trainee Tracker** | Master table by cohort, one-click attendance matrix, performance metrics, Portal ID links, slide-over profile drawer (trends, action plans, coaching & feedback, flags) |
| **Attendance** | Dedicated attendance sheet: two-week or month view by cohort, one-click cells, per-trainee totals and rate, "mark rest Present", portal check-in pull, CSV export |
| **Coaching Logs** | Filterable check-in logs with *Convert to Action Plan*, personalized action plans with nested milestones, templates, portal publishing and a print summary |
| **Trainee Flags** | Log and track trainee-side issues — Tech Issue, Tools & Access, Compliance, Other — with severity, owner, impact, status and resolution notes |
| **Dept. Operations** | Task board (Kanban with drag-and-drop, or table) and trainer schedule calendar (Day / Week / Month, click to add, drag to move) |
| **Personal Workspaces** | Per-trainer dashboard: urgent tasks from the manager, daily goals, pending tasks & plan check-ins, reminders. `+ Add Trainer` creates a new workspace and adds the trainer everywhere |
| **YTD Analytics & Reports** | KPI strip, four charts, four exportable report tables (CSV), cost entries, feedback logs, printable EOY report |
| **Common Links** | Curriculum, SOPs & rubrics, management updates with per-trainer "Mark as Read" tracking |
| **Portal Sync & Settings** | Connection settings, sync rule toggles, audit log with retry |

The top bar holds the cohort filter, date range (YTD / Q1–Q4 / Custom), global search, the live Portal Sync pill with **Sync Now**, and the Quick Action menu.

## Portal integration

All portal traffic goes through one abstraction: [`server/services/portalApi.ts`](server/services/portalApi.ts).

- **Mock mode (default)** — a simulated portal, so Sync Now, Test Connection, the sync rules and the audit log all work with no credentials. Nothing leaves the app.
- **Live mode** — set one environment variable and restart:

```bash
PORTAL_API_MODE=live npm start
```

The Base URL, API token and webhook secret come from *Portal Sync & Settings* (stored server-side; secrets are never sent back to the browser) or from `PORTAL_BASE_URL`, `PORTAL_API_TOKEN`, `PORTAL_WEBHOOK_SECRET` (see `.env.example`).

Live mode expects these REST endpoints on the portal (`Authorization: Bearer <token>`); adjust the paths in `LivePortalAdapter` if yours differ:

| Direction | Endpoint |
| --- | --- |
| Inbound | `GET /api/v1/health`, `/cohorts`, `/trainees`, `/assessments`, `/attendance?date=`, `/feedback?since=` |
| Outbound | `POST /api/v1/trainees/deployment-status`, `/action-plans`, `/resources` |

**Webhooks:** the portal can push events to `POST /api/webhooks/portal` with header `x-portal-signature` = hex HMAC-SHA256 of the raw body using the webhook secret. Supported events: `feedback.submitted`, `trainee.upserted`, `assessment.updated`, `attendance.checked_in`.

**SSO:** the SSO toggle is stored as a setting and shown in the UI, but no login screen is enforced yet — trainers currently pick who they are with the "Viewing as" selector. Wire your portal's SSO/OIDC flow in front of the API before exposing the app outside a trusted network.

## Architecture

```
server/
  index.ts              Express API: bootstrap, generic CRUD, settings, portal sync, webhooks
  db.ts                 SQLite schema (normalized, foreign keys) + data helpers
  seed.ts               Sample data
  services/portalApi.ts Portal adapter interface, mock + live adapters
  services/sync.ts      Two-way sync jobs and audit logging
src/
  store.tsx             Single client store — every widget reads the same state
  components/forms.tsx  Schema-driven create/edit forms with validation
  pages/                One file per module
```

Tech: React 18, TypeScript, Vite, Recharts, Express, SQLite.
