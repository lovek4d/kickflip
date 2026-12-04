# The skill and help drop the claims the code had left behind

Status: accepted (#1397), the first step of the skill cut: false lines are corrected before anything is cut or moved.

## Decision

- SKILL.md, the CLI's help, the `prototype-overdue` event line and the "not staging" refusal say what the code does. Nothing is cut for length, and no rule is moved.
- Help that states a rule is pinned by a test on the printed help (`board/board-cli.test.mjs`).
- **Which PRs a session reviews.** The owner names the PRs it approves or requests changes on. The comment review an incoming PR gets unasked is not one of those.
- **A report's findings.** A review or audit card asks one question per finding ([a report card ends on its report and the owner's Done](2026-11-21-1530-a-report-card-ends-on-its-report-and-the-owners-done.md)). On any other task, a pick is asked only where which finding to pursue is unclear.

## Why

An audit of SKILL.md against the code found lines that a session would follow into a refusal or past the owner: grills ending on an Implement ask, answers staging a task, a push per task. Cutting or moving those words first would have carried the faults into their new homes.
