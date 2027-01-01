# SliqDesk

Multi-tenant support desk SaaS built incrementally in 8 parts. This repository is currently at **Part 1 of 8: Project Setup**.

## Prerequisites

- Docker Desktop / Docker Engine with Docker Compose v2
- For running checks locally without Docker: Node.js 26 LTS (or Node.js >= 22.12.0) and npm

## Setup and Run (Docker Compose)

From a fresh clone (no `.env` file required—safe local defaults are built into `docker-compose.yml`):

```bash
docker compose up --build
```

Services:

- **PostgreSQL 18 (`db`)**: `localhost:5432` (volume mounted at `/var/lib/postgresql`)
- **API (`api`)**: `http://localhost:3000/health` (waits for `db` healthcheck)
- **Web (`web`)**: `http://localhost:5173` (waits for `api` healthcheck)

To customize ports or database credentials, copy `.env.example` to `.env` and edit as needed. Do not commit `.env`.

To stop the stack:

```bash
docker compose down
```

## Local Development Commands

Install dependencies in all three packages:

```bash
npm ci
(cd api && npm ci)
(cd web && npm ci)
```

Run checks from the repository root:

| Command                | What it does                                     |
| ---------------------- | ------------------------------------------------ |
| `npm run lint`         | Runs ESLint (flat config) across `api` and `web` |
| `npm run format`       | Formats files with Prettier                      |
| `npm run format:check` | Checks formatting with Prettier                  |
| `npm test`             | Runs Vitest unit/HTTP tests in `api`             |
| `npm run typecheck`    | Runs TypeScript 6.0 strict checks for both apps  |
| `npm run build`        | Builds `api` (`dist/`) and `web` (`dist/`)       |
