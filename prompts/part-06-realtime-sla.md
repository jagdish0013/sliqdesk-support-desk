# PART 6 OF 8: REAL-TIME AND SLA ALERTS

## Context
Read AGENTS.md, the assignment PDF and the existing code first.
Parts 1 to 5 are done. Do only Part 6.

## Step 1: Save this prompt
Save this full prompt, exactly as given, in
/prompts/part-06-realtime-sla.md.

## Step 2: Socket.IO
- Authenticate the handshake with the same session cookie
- Reject unknown Origin, expired sessions and removed users
- The server joins each socket to its organization room and a
  session room. Clients can never choose a room.
- Disconnect sockets on logout, session expiry, member removal
  and role change
- Events: ticket.created, ticket.updated, comment.created,
  ticket.overdue
- Payloads carry ids only; the client refetches through the API
- Emit only after the database transaction commits, including
  updates caused by unassigning a member's tickets
- Configure the Vite proxy for WebSockets

## Step 3: SLA check
- A timer in the API, outside any request, every few seconds
  (SLA_CHECK_SECONDS, default 10). Also run once on startup.
- Find high or urgent tickets that are open or in_progress,
  past slaDueAt, with no firstResponseAt and no overdueAt
- Set overdueAt with one conditional update that returns the
  changed rows, so each ticket is alerted only once and a
  simultaneous comment or update cannot be missed
- Send ticket.overdue only to that organization's room
- Never run two checks at once; log errors and keep running
- Stop the timer cleanly on shutdown

## Step 4: Tests
Cover cross-organization events, rejected connections,
disconnect on removal, overdue once only, no alert after an
Admin or Agent comment, and a ticket that became due while the
API was stopped.

## Step 5: README
Add how to trigger an SLA alert. State these limits: one API
instance only, and a live event can be lost if the API crashes
after saving (the data is still correct after a refetch).

## Done when
- All tests pass
- docker compose up --build, lint, format check and build pass

## Finally
Do not build frontend pages. Report: design decisions, files
changed, steps to verify, assumptions, and anything unfinished.
