# SliqDesk

Multi-tenant support desk SaaS built incrementally in 8 parts. This repository is currently at **Part 6 of 8: Real-Time and SLA Alerts**.

## Prerequisites

- Docker Desktop / Docker Engine with Docker Compose v2
- For running checks locally without Docker: Node.js 26 LTS (or Node.js >= 22.12.0) and npm

## Setup and Run (Docker Compose)

From a fresh clone (no `.env` file required—safe local defaults are built into `docker-compose.yml`):

```bash
docker compose up --build
```

On startup, the `api` container automatically runs `prisma migrate deploy` and the idempotent seed script (`node dist/seed.js`) before starting the HTTP server. Restarting containers or re-running the seed does not duplicate records or overwrite existing changes.

Services:

- **PostgreSQL 18 (`db`)**: `localhost:5432` (volume mounted at `/var/lib/postgresql`)
- **API (`api`)**: `http://localhost:3000/health` (waits for `db` healthcheck, runs migrate + seed on start)
- **Web (`web`)**: `http://localhost:5173` (proxies `/api/*` and `/socket.io/*` WebSockets to the API; waits for `api` healthcheck)

To customize ports or database credentials, copy `.env.example` to `.env` and edit as needed. Do not commit `.env`.

To stop the stack:

```bash
docker compose down
```

To wipe the database volume and test a clean start from scratch (re-running migrations and seed):

```bash
docker compose down -v
docker compose up --build
```

## Seeded Logins (Local Demo Only)

All seeded demo accounts use the local demo password: `DemoPass123!`

| Organization        | Name        | Email                   | Role   |
| ------------------- | ----------- | ----------------------- | ------ |
| Acme Cloud          | Alice Chen  | `admin@acme.demo`       | ADMIN  |
| Acme Cloud          | Aaron Patel | `agent@acme.demo`       | AGENT  |
| Acme Cloud          | Maya Brooks | `viewer@acme.demo`      | VIEWER |
| Northstar Logistics | Nora Vance  | `admin@northstar.demo`  | ADMIN  |
| Northstar Logistics | Leo Kim     | `agent@northstar.demo`  | AGENT  |
| Northstar Logistics | Sam Rivera  | `viewer@northstar.demo` | VIEWER |

Seeded data also includes 4 tickets (with 5 comments) in **Acme Cloud** and 3 tickets (with 4 comments) in **Northstar Logistics**.

## Local Development Commands

Install dependencies in all three packages:

```bash
npm ci
(cd api && npm ci)
(cd web && npm ci)
```

Run checks from the repository root:

| Command                | What it does                                                                   |
| ---------------------- | ------------------------------------------------------------------------------ |
| `npm run lint`         | Runs ESLint (flat config) across `api` and `web`                               |
| `npm run format`       | Formats files with Prettier                                                    |
| `npm run format:check` | Checks formatting with Prettier                                                |
| `npm test`             | Runs Vitest tests in `api` against `sliqdesk_test` (requires Postgres running) |
| `npm run typecheck`    | Generates Prisma client and runs TypeScript 6.0 checks                         |
| `npm run build`        | Generates Prisma client and builds `api` and `web`                             |
| `npm run db:migrate`   | Applies pending Prisma migrations (uses `DB_*` or `DATABASE_URL`)              |
| `npm run db:seed`      | Runs compiled idempotent seed (uses `DB_*` or `DATABASE_URL`)                  |

Database commands inside `api/`:

```bash
cd api
npx prisma validate        # Validate schema.prisma
npx prisma generate        # Regenerate Prisma 7 client into src/generated/prisma
npx prisma migrate deploy  # Apply committed migrations
npm run db:seed            # Run idempotent seed (build first with npm run build)
```

## Auth Endpoints

| Method | Path           | Purpose                                                             |
| ------ | -------------- | ------------------------------------------------------------------- |
| `POST` | `/auth/signup` | Create organization + `ADMIN` user + session cookie (201)           |
| `POST` | `/auth/login`  | Verify email/password + set session cookie (200)                    |
| `POST` | `/auth/logout` | Delete session + clear cookie (204)                                 |
| `GET`  | `/auth/me`     | Return authenticated user, role, and organization (200, needs auth) |

## Member Endpoints

| Method   | Path           | Access               | Purpose                                                                 |
| -------- | -------------- | -------------------- | ----------------------------------------------------------------------- |
| `GET`    | `/members`     | Any logged-in user   | List active members (`email` returned to `ADMIN` only)                  |
| `POST`   | `/members`     | `ADMIN` only (`403`) | Add member with role and temporary password (201, duplicate email 409)  |
| `PATCH`  | `/members/:id` | `ADMIN` only (`403`) | Change member role (last active `ADMIN` protected; `VIEWER` unassigns)  |
| `DELETE` | `/members/:id` | `ADMIN` only (`403`) | Soft-delete member, revoke sessions, unassign open/active tickets (204) |

## Ticket & Comment Endpoints

| Method  | Path                    | Access                 | Purpose                                                               |
| ------- | ----------------------- | ---------------------- | --------------------------------------------------------------------- |
| `POST`  | `/tickets`              | `ADMIN`, `AGENT`       | Create open ticket with optional assignee and SLA deadline (201)      |
| `GET`   | `/tickets`              | Any logged-in user     | List/filter (`status`, `priority`, `assignee` or `unassigned`), paged |
| `GET`   | `/tickets/:id`          | Any logged-in user     | Fetch ticket details (`404` for other orgs)                           |
| `PATCH` | `/tickets/:id`          | `ADMIN`, assigned/open | Update `status`, `priority`, `assigneeId` only (strict transitions)   |
| `GET`   | `/tickets/:id/comments` | Any logged-in user     | List comments oldest-first, paginated                                 |
| `POST`  | `/tickets/:id/comments` | `ADMIN`, `AGENT`       | Add comment; first response sets `firstResponseAt` & clears overdue   |

Tests use the dedicated `DB_TEST_NAME` database (default `sliqdesk_test`, auto-created and migrated on test startup; optional `TEST_DATABASE_URL` override) and refuse to run against the development database `DB_NAME`. Start PostgreSQL first (`docker compose up -d db`), then run:

```bash
npm test
```

## Real-Time Events & SLA Alerts

Socket.IO authenticates with the `sliqdesk_session` cookie (validating `Origin`, expiry, and `removedAt`), joins each socket server-side to its organization room and session room, and emits ID-only payloads (`ticket.created`, `ticket.updated`, `comment.created`, `ticket.overdue`) strictly after DB commits.

### How to Trigger an SLA Alert

1. Start the stack with defaults (`SLA_MINUTES=2`, `SLA_CHECK_SECONDS=10`), or lower them in `.env` (e.g., `SLA_MINUTES=1`, `SLA_CHECK_SECONDS=5`).
2. Create a `high` or `urgent` ticket via `POST /api/tickets` (or wait for the seeded urgent ticket `Production SSO login returning 502` after restarting from a clean volume).
3. Do not add an `ADMIN` or `AGENT` comment before `slaDueAt` passes.
4. On the next check tick (or immediately on API startup if it became due while stopped), the worker flags `overdueAt` atomically and emits `ticket.overdue` (`{ ticketId }`) to that organization's room.

### Known Limits

- **Single API instance only:** Socket.IO uses the default in-memory adapter (no Redis), so real-time events only reach clients connected to the same API instance.
- **At-most-once live delivery on crash:** Events are emitted after the database transaction commits. If the API process crashes between commit and emit, the live event can be lost, though the database state remains correct after a refetch.
