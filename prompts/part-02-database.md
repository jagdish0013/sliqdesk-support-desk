# PART 2 OF 8: DATABASE AND SEED

## Context
Read AGENTS.md, the assignment PDF and the existing code first.
Part 1 (setup) is done. Do only Part 2.

## Step 1: Save this prompt
Save this full prompt, exactly as given, in
/prompts/part-02-database.md.

## Step 2: Database schema (Prisma 7)
Follow the Prisma 7 setup: prisma.config.ts, the prisma-client
generator and the @prisma/adapter-pg driver adapter.

Models:
- Organization: name
- User: organizationId, name, email (unique, lowercase),
  passwordHash, role, removedAt (soft delete keeps history)
- Session: userId, tokenHash (unique), expiresAt
- Ticket: organizationId, title, description, status, priority,
  assigneeId (optional), createdById, slaDueAt, firstResponseAt,
  overdueAt
- Comment: organizationId, ticketId, authorId, body

Enums:
- Role: ADMIN, AGENT, VIEWER
- Status: open, in_progress, resolved, closed
- Priority: low, medium, high, urgent

Rules:
- UUID ids, createdAt and updatedAt where useful
- The database itself must block cross-organization links: use
  composite foreign keys so a ticket's creator and assignee, and
  a comment's ticket and author, share its organizationId
- Do not cascade-delete history
- Add indexes for ticket list filters, pagination, comments
  and the overdue check

## Step 3: Migration and seed
- Create the first migration
- Seed 2 organizations, each with 1 Admin, 1 Agent, 1 Viewer,
  and a few tickets with comments
- Hash passwords with bcrypt
- Seed must be safe to run many times without duplicates or
  overwriting user changes
- docker compose up must run migrations and seed automatically
  before the API starts

## Step 4: README
Add seeded logins (demo passwords only) and database commands.

## Done when
- docker compose down -v, then docker compose up --build works
- Restarting does not duplicate seed data
- Linking records from two organizations is rejected by the
  database (show me how you checked)
- Lint, format check, tests and build pass

## Finally
Do not build auth or API routes. Report: schema decisions and
trade-offs, files changed, commands to verify, assumptions,
and anything unfinished.
