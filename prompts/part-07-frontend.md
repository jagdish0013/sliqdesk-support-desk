# PART 7 OF 8: REACT FRONTEND

## Context
Read AGENTS.md, the assignment PDF and the existing code first.
Parts 1 to 6 are done. Do only Part 7.

## Step 1: Save this prompt
Save this full prompt, exactly as given, in
/prompts/part-07-frontend.md.

## Step 2: Pages (React Router)
- Sign up and log in, plus a logout button
- Ticket list: filters for status, priority and assignee,
  pagination, overdue badge
- Create ticket form
- Ticket detail: status, priority, assignee, comments
  (paginated) and add comment
- Members page (ADMIN only): add, change role, remove

## Step 3: Rules
- Use the existing API through the Vite proxy, with the
  session cookie. Do not store tokens in localStorage.
- Keep it simple: plain CSS, fetch, no UI or state libraries
- Show controls by role:
  VIEWER sees no create, comment or update controls
  AGENT can update only unassigned tickets or their own
  Closed tickets are read-only
- Show only valid status transitions
- Show loading, empty and error states, including API errors
- 401 sends the user to login and clears cached data
- Never render user content as raw HTML

## Step 4: Live updates
- One Socket.IO connection, closed on logout
- On ticket and comment events, refetch the affected data
- On ticket.overdue, update the badge and show an in-app
  notification
- After a reconnect, refetch /auth/me and the current page, so
  missed events and role changes appear. If the server
  disconnected the socket, check the session and reconnect.
- Member changes must refresh assignee lists on the next load
- Do not overwrite text the user is typing

## Step 5: Tests
Add a few unit tests for the role and status rules used by
the UI.

## Done when
- Two browsers in the same organization see changes live
- A browser from the other organization sees nothing
- Refreshing any page works
- docker compose up --build, lint, format check, tests and
  build pass

## Finally
Do not add features or change the API without asking me.
Report: files changed, manual test steps for each role,
assumptions, and anything unfinished.
