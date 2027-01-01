# SliqDesk — Project Rules (AGENTS.md)

## Context

SliqDesk is a multi-tenant support desk SaaS built across 8 parts:

1. Setup
2. Database and seed
3. Auth
4. Members
5. Tickets and comments
6. Real-time and SLA
7. Frontend
8. README

## Stack and versions

- Node.js 26 LTS, npm, TypeScript 6.0 (strict mode)
- Express 5, PostgreSQL 18, Prisma 7 (never 8), Zod 4
- Socket.IO 4, React 19, React Router, Vite 8
- Vitest, Supertest, ESLint (flat config), Prettier
- Docker Compose. No Redis.

## Rules

- Use the latest stable release within the versions above. No beta, RC or deprecated APIs. Check official docs if unsure.
- Build only what the assignment requires. Ask before adding anything else.
- Install a library only in the part that needs it.
- Every tenant query filters by `organizationId`, taken from the session and never from the request.
- Enforce permissions on the server. Validate all input.
- No secrets in the repo. Do not add the assignment PDF to it.
- Never commit or push; the user does that.
- Do only the current part.
- At the start of every part, save the full prompt in `/prompts` as `part-NN-name.md` before coding. Save follow-up fix prompts in the same file.
