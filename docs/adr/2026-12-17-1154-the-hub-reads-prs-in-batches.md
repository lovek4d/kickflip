# The hub reads PRs in batches

The hub's GitHub check asked for every watched PR on every board in one GraphQL query, with the repos' open PRs, open
issues and issue feed. Each PR brings its last 50 comments, 50 reviews and 50 review threads, so with several boards the
query ran past GitHub's time limit: a 504, or a body cut short. The whole query failed, no PR got the check's time, and
every board's GitHub link said every PR "missed the last check", though the fault was one query.

## Decision

- **The repos' reads go in a query of their own**: the login, the rate limit, each repo's open PRs and open issues and
  the issue feed's first pages (`hub/pr-report.mjs` fetchPRs). A slow PR read no longer loses them. When this query
  fails, the check fails as a whole, as before.
- **The PRs follow in batches of `PR_BATCH` (10)**, one query each, in turn, each bringing the rate limit, so the check
  reports the points left after its last query.
- **A batch that fails as a whole is asked again once, as two halves** (a one-PR batch as itself). Each PR of a half
  that fails again gets `{error, reason}`, the reason gh's first line, as a PR GitHub couldn't resolve already did. The
  other batches land. Any whole-query failure is retried, not just a 504 or a cut-short body: gh exits 1 for every HTTP
  error and tells them apart only in its printed text, which workflow logic doesn't read
  ([Workflow logic reads stored fields, never free text](2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md)).
- **The check stores each unanswered PR's reason** in `github-state.json`'s `lastCheck.unanswered` (`{repo#pr: reason}`),
  set where the error is made, and every PR's when the check fails as a whole. A board's GitHub link reads it: "GitHub
  didn't answer the last check for #a, #b: HTTP 504: …". A PR that missed the check with no reason stored still reads
  "missed the last check".

Amends [the hub checks every minute while you're here and every 5 when away](2026-11-04-0226-the-hub-checks-every-minute-while-youre-here-and-every-5-when-away.md):
the check is several queries, not one.
