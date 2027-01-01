# PART 5 OF 8: TICKETS AND COMMENTS

## Context
Read AGENTS.md, the assignment PDF and the existing code first.
Parts 1 to 4 are done. Do only Part 5.

## Step 1: Save this prompt
Save this full prompt, exactly as given, in
/prompts/part-05-tickets.md.

## Step 2: API
- POST /tickets: title, description, priority, optional assignee
- GET /tickets: filter by status, priority, assignee (or
  unassigned), paginated with page and limit (max 100), stable
  sort, return total
- GET /tickets/:id
- PATCH /tickets/:id: status, priority, assignee only
- GET /tickets/:id/comments: paginated, oldest first
- POST /tickets/:id/comments

## Step 3: Permissions
- All roles can view. VIEWER cannot create, comment or update.
- ADMIN can update any ticket
- AGENT can update only tickets that are unassigned or assigned
  to them
- Assignee must be an active ADMIN or AGENT of the same
  organization
- Another organization's ticket or comment returns 404

## Step 4: Rules
- New tickets are open
- open -> in_progress, closed
- in_progress -> open, resolved
- resolved -> in_progress, closed
- closed -> nothing. A closed ticket cannot be updated or
  commented on (409)
- Invalid transitions return 409
- Enforce permission and state safely when two requests run at
  the same time
- Avoid N+1 queries
- Never return passwordHash

## Step 5: SLA fields (no background check yet)
- SLA_MINUTES env variable, default 2
- For high or urgent: slaDueAt = createdAt + SLA_MINUTES
- If priority is raised to high or urgent and there is no first
  response, set slaDueAt from now. If lowered, clear slaDueAt
  and overdueAt.
- Changing between high and urgent keeps the same deadline
- The first ADMIN or AGENT comment sets firstResponseAt and
  clears overdueAt

## Step 6: Tests
Cover every role, every allowed and blocked transition, closed
tickets, cross-organization access, filters, pagination,
assignee rules and the SLA fields.

## Done when
- All tests pass
- docker compose up --build, lint, format check and build pass

## Finally
Do not build Socket.IO, the SLA job or frontend pages. Report:
design decisions, files changed, curl commands to verify,
assumptions, and anything unfinished.
