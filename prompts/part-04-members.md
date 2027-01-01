# PART 4 OF 8: MEMBER MANAGEMENT AND PERMISSIONS

## Context
Read AGENTS.md, the assignment PDF and the existing code first.
Parts 1 to 3 are done. Do only Part 4.

## Step 1: Save this prompt
Save this full prompt, exactly as given, in
/prompts/part-04-members.md.

## Step 2: API
- GET /members: any logged-in user gets id, name and role of
  active members (needed for assignee lists). Only ADMIN also
  gets email.
- POST /members: ADMIN adds name, email, role and a temporary
  password
- PATCH /members/:id: ADMIN changes role
- DELETE /members/:id: ADMIN removes (soft delete)

## Step 3: Rules
- Reuse the auth middleware, Zod and error format from Part 3
- organizationId always comes from the session
- A member of another organization returns 404
- AGENT and VIEWER get 403 on add, change and remove
- The organization must always keep at least one active ADMIN.
  Enforce this safely when two requests run at the same time.
- On removal: set removedAt and delete their sessions
- When a member is removed or becomes VIEWER, unassign their
  tickets that are not closed, in the same transaction
- Closed tickets stay unchanged
- Role changes apply on the very next request
- Duplicate email (including a removed user's) returns 409
- Never return passwordHash

## Step 4: Tests
Cover each role, cross-organization access, last ADMIN,
two admins demoting each other at the same time, removed user
losing access, and ticket unassignment.

## Done when
- All tests pass against the test database
- docker compose up --build, lint, format check and build pass

## Finally
Do not build ticket routes, realtime or frontend pages. Report:
the permission design, files changed, curl commands to verify,
assumptions, and anything unfinished.
