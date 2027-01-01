# PART 3 OF 8: AUTH AND TENANT CONTEXT

## Context
Read AGENTS.md, the assignment PDF and the existing code first.
Parts 1 and 2 are done. Do only Part 3.

## Step 1: Save this prompt
Save this full prompt, exactly as given, in
/prompts/part-03-auth.md.

## Step 2: API
- POST /auth/signup: organization name, name, email, password.
  Create the organization and its ADMIN user in one transaction.
- POST /auth/login
- POST /auth/logout: delete the session and clear the cookie
- GET /auth/me: user, role and organization

## Step 3: Security rules
- Validate all input with Zod; trim and lowercase emails
- Hash passwords with bcrypt; require 8 characters minimum and
  reject passwords over 72 bytes
- Session token: 32 random bytes. Store only its SHA-256 hash.
- Cookie: httpOnly, SameSite=Lax, expiry set. Secure is
  configurable so local http still works.
- Reject state-changing requests from an unknown Origin
- The web app calls the API through the Vite proxy
- Same error message for wrong email and wrong password
- Duplicate email returns 409
- Never return or log passwordHash or tokens

## Step 4: Middleware
- requireAuth: load the session and user on every request;
  reject expired sessions and removed users (401)
- requireRole: check roles on the server (403)
- Put userId, organizationId and role on the request from the
  database only, never from client input
- One central error handler with a consistent JSON error format

## Step 5: Tests
Cover signup, login, wrong password, duplicate email, logout,
expired session, removed user and wrong role. Tests use a
separate test database and never touch development data.
Keep one documented command.

## Done when
- Seeded users can log in
- After logout the old cookie returns 401
- docker compose up --build, lint, format check, tests and
  build pass

## Finally
Do not build member, ticket or frontend pages. Report: auth
decisions and trade-offs, files changed, curl commands to
verify, assumptions, and anything unfinished.


---

## Follow-up Prompt

Update database environment configuration to use `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_TEST_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_SSL`, `DB_POOL_MAX`, `DB_POOL_MIN`, `DB_POOL_ACQUIRE_MS`, `DB_POOL_IDLE_MS`, and create a gitignored `.env` file. (`DB_PASSWORD` redacted here to keep secrets out of git.)
