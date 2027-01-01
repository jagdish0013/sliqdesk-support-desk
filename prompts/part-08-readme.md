# PART 8 OF 8: README AND FINAL CHECKS

## Context
Read AGENTS.md, the assignment PDF and the whole
codebase first. Parts 1 to 7 are done. Do only Part 8.

## My AI notes (use only these facts, do not invent any)
- Tools used and what for: <write here>
- One suggestion I rejected or corrected: <write here>

## Step 1: Save this prompt
Save this full prompt, exactly as given, in
/prompts/part-08-readme.md.

## Step 2: Audit before writing
Check every requirement in the PDF against the code and tests.
Check especially: cross-organization access on every route and
socket event, server-side role checks, input validation, and
secrets in the files and git history. Report problems to me
before changing any code.

## Step 3: README sections
- Setup: run, seeded logins, tests, lint, trigger an SLA alert
- Architecture: Mermaid diagram and short explanation
- Key decisions with trade-offs: tenant isolation, data model,
  auth, real-time, background processing
- API: short endpoint list with roles
- Implementation status: table of every requirement marked
  done, partial or not done. For anything not done: what is
  missing, why, and how to finish it
- Assumptions
- Next steps, including what changes at 100 times the load
- AI usage (from my notes)

## Rules
- Describe only what the code really does
- Mark "done" only if you verified it
- Keep it short and in simple English
- No new features

## Done when
From a clean clone in a new folder, with no .env file:
docker compose up --build, lint, format check, tests and build
all pass.

## Finally
Report: audit results, check results, anything unfinished, and
10 likely review-call questions with short answers pointing to
the relevant files.


---

## Follow-up Prompt

1. Should I apply the 2 clean-clone fixes (api/package.json "test" + .gitattributes) and re-verify? No

2. What should I put under AI Usage (Tools used and what for + One suggestion I rejected or corrected), or should I leave the <write here> placeholders for you to edit? Please write something
