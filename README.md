# SliqDesk

SliqDesk is a small multi-tenant support desk SaaS built with Node.js 26, Express 5, PostgreSQL 18, Prisma 7, Zod 4, Socket.IO 4, React 19, React Router 8, and Vite 8.

## Setup

### Prerequisites

- Docker Desktop / Docker Engine with Docker Compose v2
- For local checks without Docker: Node.js 26 LTS (or Node.js >= 22.12.0) and npm

### Run with Docker Compose

From a fresh clone (no `.env` file needed—safe local defaults are built in):

```bash
docker compose up --build
```

On startup, the `api` container waits for PostgreSQL's healthcheck, runs `prisma migrate deploy`, runs the idempotent seed script (`node dist/seed.js`), and starts the server. Restarting containers does not duplicate rows or overwrite edits.

- **Web:** `http://localhost:5173` (proxies `/api/*` and `/socket.io/*` to the API)
- **API health:** `http://localhost:3000/health`
- **PostgreSQL 18:** `localhost:5432` (volume mounted at `/var/lib/postgresql`)

To customize ports, DB settings, or SLA timing, copy `.env.example` to `.env`. Never commit `.env`.

To reset the database volume and start clean:

```bash
docker compose down -v
docker compose up --build
```

### Seeded Logins (Local Demo Only)

All demo accounts use password `DemoPass123!`

| Organization        | Name        | Email                   | Role   |
| ------------------- | ----------- | ----------------------- | ------ |
| Acme Cloud          | Alice Chen  | `admin@acme.demo`       | ADMIN  |
| Acme Cloud          | Aaron Patel | `agent@acme.demo`       | AGENT  |
| Acme Cloud          | Maya Brooks | `viewer@acme.demo`      | VIEWER |
| Northstar Logistics | Nora Vance  | `admin@northstar.demo`  | ADMIN  |
| Northstar Logistics | Leo Kim     | `agent@northstar.demo`  | AGENT  |
| Northstar Logistics | Sam Rivera  | `viewer@northstar.demo` | VIEWER |

Seeded data includes 4 tickets (5 comments) in **Acme Cloud** and 3 tickets (4 comments) in **Northstar Logistics**.

### Tests, Lint, Format, and Build

Install dependencies once when running checks on the host:

```bash
npm ci
(cd api && npm ci)
(cd web && npm ci)
```

With PostgreSQL running (`docker compose up -d db` or the full stack):

```bash
npm test              # Runs API (34) + Web (4) Vitest tests
npm run lint          # ESLint 10 flat config across api and web
npm run format:check  # Prettier formatting check
npm run typecheck     # Prisma generate + TypeScript 6.0 strict check
npm run build         # Builds api (dist/) and web (dist/)
```

Tests automatically create and migrate the separate `sliqdesk_test` database (`DB_TEST_NAME` / `TEST_DATABASE_URL`) and refuse to run against the development database.

### How to Trigger an SLA Alert

1. Start the stack with defaults (`SLA_MINUTES=2`, `SLA_CHECK_SECONDS=10`), or lower them in `.env` (for example `SLA_MINUTES=1`, `SLA_CHECK_SECONDS=5`) and restart `api`.
2. Log in as an `ADMIN` or `AGENT` and create a `high` or `urgent` ticket.
3. Do not add an `ADMIN` or `AGENT` comment before `slaDueAt` passes.
4. On the next check tick (or immediately on API restart if it became due while stopped), the ticket gets `overdueAt`, shows an `OVERDUE` badge, and connected members of that organization receive a live SLA notification banner.

## Architecture

```mermaid
flowchart LR
  Browser["React 19 SPA"] -->|"HTTP /api & WS /socket.io"| Web["Vite 8 Server / Proxy"]
  Web -->|"Same-origin proxy"| API["Express 5 + Socket.IO 4"]
  API -->|"Prisma 7 (@prisma/adapter-pg)"| DB[("PostgreSQL 18")]
  SLA["SLA Interval Worker (inside API)"] -->|"Atomic UPDATE ... RETURNING"| DB
  SLA -->|"ticket.overdue (org room)"| API
```

- **Web (`web/`):** React 19 + React Router 8 SPA using plain CSS, `fetch`, and one Socket.IO connection. All API and WebSocket calls go through the Vite proxy so cookies stay same-origin.
- **API (`api/`):** Express 5 server exposing auth, members, tickets, comments, and health routes. Input is validated with Zod 4, sessions live in PostgreSQL, and Socket.IO broadcasts ID-only events after DB commits.
- **SLA Worker (`api/src/sla/checker.ts`):** Runs once on startup and every `SLA_CHECK_SECONDS`, flagging overdue tickets in one conditional `UPDATE ... RETURNING` query and notifying only that ticket's organization room.
- **Database:** PostgreSQL 18 with composite foreign keys enforcing organization isolation at the schema level. No Redis is used.

## Key Decisions and Trade-offs

| Area                  | Choice                                                                                                     | Trade-off                                                                                                    |
| --------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Tenant isolation      | `organizationId` always from the DB session, cross-org IDs return `404`, plus composite FKs in PostgreSQL. | Adds `organizationId` onto `comments` and composite unique keys, but blocks cross-org links even in raw SQL. |
| Data model            | UUID IDs, `ON DELETE RESTRICT` everywhere, soft-delete users (`removedAt`), raw `CHECK` for email case.    | Preserves full history and blocks accidental cascades; removed users' emails stay reserved (`409`).          |
| Auth                  | Opaque 32-byte random tokens in `HttpOnly; SameSite=Lax` cookie; SHA-256 hash stored in `sessions`.        | One DB lookup per request, but logout, expiry, removal, and role changes take effect immediately.            |
| Concurrency & RBAC    | Server-side `requireAuth`/`requireRole`; `FOR UPDATE` row locks on org (admins) and ticket (state/owner).  | Slightly higher write contention within one org/ticket, but prevents last-admin and ticket update races.     |
| Real-time             | Socket.IO 4 with cookie auth, server-only rooms (`org:*`, `session:*`), ID-only post-commit events.        | Single API instance only (in-memory adapter) and a live event can be lost if the API crashes after commit.   |
| Background processing | Startup + interval SQL scan (`UPDATE ... RETURNING`) inside the API with an overlap guard.                 | Simple zero-Redis setup that survives restarts; multiple API instances would benefit from a shared queue.    |

## API

All routes except `/health`, `/auth/signup`, `/auth/login`, and `/auth/logout` require a valid session cookie (`sliqdesk_session`). Cross-origin state-changing requests with an unknown `Origin` return `403`. Errors use `{ error: { code, message, details? } }`.

| Method   | Path                    | Access                          | Summary                                                             |
| -------- | ----------------------- | ------------------------------- | ------------------------------------------------------------------- |
| `GET`    | `/health`               | Public                          | Health status check                                                 |
| `POST`   | `/auth/signup`          | Public                          | Create organization + `ADMIN` + session cookie (`201`, dup `409`)   |
| `POST`   | `/auth/login`           | Public                          | Verify credentials + set session cookie (`200`, invalid `401`)      |
| `POST`   | `/auth/logout`          | Public                          | Delete session, disconnect sockets, clear cookie (`204`)            |
| `GET`    | `/auth/me`              | Any logged-in                   | Current user, role, and organization (`200`)                        |
| `GET`    | `/members`              | Any logged-in                   | Active org members (`email` returned to `ADMIN` only)               |
| `POST`   | `/members`              | `ADMIN`                         | Add member with role and temporary password (`201`)                 |
| `PATCH`  | `/members/:id`          | `ADMIN`                         | Change role; protects last `ADMIN`; `VIEWER` unassigns open tickets |
| `DELETE` | `/members/:id`          | `ADMIN`                         | Soft-delete member, delete sessions, unassign non-closed tickets    |
| `POST`   | `/tickets`              | `ADMIN`, `AGENT`                | Create open ticket (`slaDueAt` set for `high`/`urgent`)             |
| `GET`    | `/tickets`              | Any logged-in                   | Filter (`status`, `priority`, `assignee` / `unassigned`), paginated |
| `GET`    | `/tickets/:id`          | Any logged-in                   | Ticket detail (`404` for other orgs)                                |
| `PATCH`  | `/tickets/:id`          | `ADMIN`, unassigned/own `AGENT` | Update `status`, `priority`, `assigneeId` only (strict transitions) |
| `GET`    | `/tickets/:id/comments` | Any logged-in                   | Oldest-first paginated comments (`404` for other orgs)              |
| `POST`   | `/tickets/:id/comments` | `ADMIN`, `AGENT`                | Add comment; first reply sets `firstResponseAt`, clears `overdueAt` |

Socket.IO events (ID-only payloads, org room only): `ticket.created`, `ticket.updated`, `comment.created`, `ticket.overdue`.

## Implementation Status

| Requirement                        | Status  | Notes                                                                                                    |
| ---------------------------------- | ------- | -------------------------------------------------------------------------------------------------------- |
| Docker Compose one-command startup | Done    | Verified with `docker compose up --build` and no `.env` file (`db`, `api`, `web` all healthy).           |
| Database schema, migration, seed   | Done    | Prisma 7 + Postgres 18 composite FKs, `CHECK`, partial SLA index, idempotent bcrypt seed.                |
| Sign up, login, logout, `/auth/me` | Done    | Atomic org+admin signup, opaque hashed cookie sessions, origin guard, Zod 4 validation, 9 tests passing. |
| Member management & role rules     | Done    | Add/role/soft-delete, email hidden from non-admins, last-admin lock, unassigns non-closed, 10 tests.     |
| Tickets, transitions, comments     | Done    | RBAC, strict transitions, closed read-only, filters, pagination, SLA fields, race safety, 8 tests.       |
| Real-time updates (Socket.IO)      | Partial | Implemented & verified by automated tests + WS proxy probe; manual 3-browser UI check not yet done.      |
| SLA overdue background alert       | Done    | Startup + interval atomic `UPDATE ... RETURNING`, emits once to org room, 5 realtime/SLA tests passing.  |
| React frontend (role-aware + live) | Partial | Built, linted, typechecked, 4 unit tests, HTTP 200 on all SPA refreshes; manual UI walkthrough pending.  |
| Documentation & AI usage notes     | Done    | All required README sections written, including factual AI usage notes from the build session.           |

To finish the partial items: run the manual 3-window browser check (two Acme tabs + one Northstar tab).

## Assumptions

- **New member access:** An `ADMIN` sets a temporary password when adding a member (no real email sending).
- **Email uniqueness:** Emails are globally unique and lowercase (including removed users) to preserve login clarity and history.
- **Status transitions:** `open -> in_progress | closed`, `in_progress -> open | resolved`, `resolved -> in_progress | closed`, `closed -> []`. Closed tickets cannot be updated or commented on.
- **Viewer permissions:** `VIEWER` cannot create tickets, comment, or update tickets; seeded tickets/comments are authored by `ADMIN`/`AGENT` only.
- **Ticket assignment:** Removing a member or demoting them to `VIEWER` unassigns their non-closed tickets while keeping closed tickets unchanged.
- **SLA timing:** Defaults to `SLA_MINUTES=2` and `SLA_CHECK_SECONDS=10`. Switching between `high` and `urgent` keeps the same deadline; lowering clears `slaDueAt` and `overdueAt`; first `ADMIN`/`AGENT` comment sets `firstResponseAt` and clears `overdueAt`.
- **Single-instance limits:** In-memory Socket.IO adapter only (one API instance). If the API crashes right after committing a write and before emitting, the live event is lost, though data is correct on refetch.
- **Web serving in Docker:** `web` runs `vite preview` on `node:26` so both `/api` and `/socket.io` proxy cleanly without adding an nginx container.

## Next Steps

With more time:

- Add end-to-end Playwright tests covering the 3-browser live update and role flows.
- Add structured request logging, rate limiting, and audit logs for ticket/member changes.
- Add a CI pipeline running lint, format check, typecheck, tests, and build.
- Replace `vite preview` with a dedicated static web server/reverse proxy and add HTTPS + `COOKIE_SECURE=true` in production.

At **100x load**:

- Move Socket.IO to a **Redis adapter** (or managed pub/sub) so multiple API instances share real-time events.
- Add an **outbox table** (or durable job queue) so post-commit real-time events cannot be lost on process crash.
- Run the **SLA checker** in a dedicated worker process (or partitioned `FOR UPDATE SKIP LOCKED` batches) instead of inside every API instance.
- Switch ticket/comment pagination from offset (`skip`/`take`) to **cursor pagination** and consider read replicas + connection pooling (PgBouncer).

## AI Usage

- **Tools used and what for:** Antigravity (AI coding assistant) was used across Parts 1–8 to scaffold the project, draft the Prisma 7 schema and migration, implement Express 5 routes, auth/RBAC middleware, Socket.IO real-time updates, the SLA worker, and the React 19 frontend, write Vitest/Supertest tests, run verification checks, and draft this README.
- **One suggestion I rejected or corrected:** Rejected running `npm audit fix --force` in `api/` because it would have upgraded Prisma from `7.10.1` to Prisma 8 (disallowed by `AGENTS.md`), and corrected the initial `POSTGRES_*` env naming to use explicit `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_TEST_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_SSL`, and `DB_POOL_*` settings with a gitignored local `.env` file. Also declined adding `.gitattributes` and modifying `api/package.json`'s `test` script during the final audit.
