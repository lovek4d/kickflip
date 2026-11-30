# Every GitHub post the board makes is signed and marked

Owner (#1275): the orchestrator's GitHub posts must not read as the owner's, and an audit of what is labelled the owner versus the orchestrator.

The board posts to GitHub through the owner's gh login, so the author is never the tell. The PR poll tells ours from the owner's by the `<!-- claude-bridge -->` marker ([posts end with the signature](2026-11-24-0200-posts-end-with-the-signature-and-no-longer-lead-with-the-robot.md)).

- **One helper.** `signed(words)` in `hub/pr-report.mjs` ends words with the signature line and the marker. `postToPR` and the GitHub ticket provider's issue comments (the land and PR-opened lines) and issue bodies all use it.
- **The nightly suite's ask** carries `asked {by: 'nightly'}`, so its thread reads "Filed by the nightly suite" from "Nightly suite", where it opened as "You".
- **The waits sheet** names the owner "You" for a PR comment they wrote, as the thread does.
- **Raw `gh pr review`** is only for approve and request changes; SKILL.md has its body carry the signature and marker, and a comment review goes through `review post`.
- Linear comments and issue bodies are unchanged: the poll reads only GitHub PRs.
