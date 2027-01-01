# PART 1 OF 8: PROJECT SETUP

## Context
We are building SliqDesk, the multi-tenant support desk in the
attached assignment. Read the whole PDF before you start.
Parts: 1 Setup, 2 Database and seed, 3 Auth, 4 Members,
5 Tickets and comments, 6 Real-time and SLA, 7 Frontend, 8 README.

## Step 1: Create AGENTS.md with these project rules
Stack and versions:
- Node.js 26 LTS, npm, TypeScript 6.0 (strict mode)
- Express 5, PostgreSQL 18, Prisma 7 (never 8), Zod 4
- Socket.IO 4, React 19, React Router, Vite 8
- Vitest, Supertest, ESLint (flat config), Prettier
- Docker Compose. No Redis.
Rules:
- Use the latest stable release within the versions above.
  No beta, RC or deprecated APIs. Check official docs if unsure.
- Build only what the assignment requires. Ask before adding
  anything else.
- Install a library only in the part that needs it.
- Every tenant query filters by organizationId, taken from the
  session and never from the request.
- Enforce permissions on the server. Validate all input.
- No secrets in the repo. Do not add the assignment PDF to it.
- Never commit or push; I do that.
- Do only the current part.
- At the start of every part, save the full prompt in /prompts
  as part-NN-name.md before coding. Save follow-up fix prompts
  in the same file.

## Step 2: Save this prompt
Create a /prompts folder and save this full prompt, exactly as
given, in /prompts/part-01-setup.md.

## Step 3: Build the setup
- /api: Express + TypeScript, with GET /health
- /web: React + TypeScript + Vite, with a placeholder page
- docker-compose.yml: db, api, web. db has a healthcheck and
  api waits for it. Use node:26 and postgres:18 images, with the
  db volume mounted at /var/lib/postgresql
- Works from a fresh clone with no .env file (safe defaults)
- .env.example, .gitignore, .dockerignore, lock files
- Scripts for lint, format, test and build
- One basic test for /health
- README with setup, test and lint commands

## Done when
- docker compose up --build starts all 3 services
- Lint, format check, tests and build pass

## Finally
Run those checks and fix any errors. Then report: files created
with a one-line explanation, installed versions, commands to
verify, assumptions, and anything unfinished.


---

## Follow-up Prompt

docker compose up --build runtime startup: Not verified end-to-end because the Docker Desktop daemon was not running on this machine (failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine). docker compose config validated cleanly. Once Docker Desktop is started, run docker compose up --build (I can re-verify it for you then).

please insstal it and run it and check

Used separate package.json / package-lock.json files for root, api/, and web/ (matching the request for "lock files" and keeping api and web installs isolated inside Docker).
Used root build context (.) with dockerfile: api/Dockerfile and dockerfile: web/Dockerfile so a single root .dockerignore governs both builds.
Served web in Docker via vite preview --host 0.0.0.0 --port 5173 after npm run build to stay strictly on node:26 without adding an extra nginx image.
Kept GET /health database-independent in Part 1 because PostgreSQL/Prisma wiring belongs to Part 2.
Left local node compatibility at >=22.12.0 in engines because this machine currently has Node v22.23.1, while Docker builds use node:26.

and please assume it
