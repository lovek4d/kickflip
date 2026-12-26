# Rules for starting, building and landing

These rules were written only in the glossary. Each was checked against the code and moved here as [a glossary entry says what the word means, and its rules are in decisions](2026-12-25-1600-a-glossary-entry-says-what-the-word-means.md) says, under the word it is about.

### Review on GitHub

- Every task with an open PR shows the link in its details, on the Links line: after "Open in VS Code ↗", and before a pushed branch's link and Open message.
- It reads "Review draft on GitHub ↗" on a draft and "Review on GitHub ↗" once the PR is ready, with no PR number.
- It is orange while the task's action is the draft's Ready or the PR's manual steps (`RESOLVED_BY` in `board/public/ui-enums.js`).

### Install

- Main's bar above the lanes is one row (`mainBar` in `board/public/ui-try.js`). It replaces the two rows of [Main's bar is two rows](2026-11-10-0940-main-bar-is-two-rows.md), whose words still hold.
  - At the left: the repo's owner/name, then `<branch>@<sha>`, its age in muted text and the refresh icon. When they don't fit, the commit, its age and the icon wrap together under the name.
  - At the right: Updating… (a spinner, counting) or Update failed, then Visit or Install.
- Update failed opens a bottom sheet with the last 40 lines of `data/try/main.log` and Retry.
- Retry builds the recorded commit that failed, even if origin has moved since.
- Retry shows a refusal in the sheet and is disabled while main builds. Another failure refreshes the log, and a build that comes up closes the sheet with the toast "Main is up again at <sha>."
- The refresh icon shows on any board whose repo has an origin. A tap or click always pulls again, on any device, and a pull that fails opens its reason under the icon.
- A Done task has no Build button, so it has no Install.

### Build button

- It sits after Notes in the open task's workflow row.
- Visit opens `https://<host>:<port>/`, or `http://127.0.0.1:<port>/` when the board's own page is open over http, as it is while the tailnet is off (`tryURL` in `board/public/ui-try.js`).

### Start

- Start sits beside Reply in a Todo task's thread box, whether or not the task is blocked, until the task is staged or ready.
- Its confirm reads "Start #92? Claude takes it from here and stages it for the orchestrator's review.", the same on a blocked task.
- It is orange only while Start is the task's next step. In the New task sheet it is always orange.

### Auto-triage

- The overnight triage asks about its doubts on the task filed for its night, all in one `question add`, grouped where one answer settles several (`TODO_STEP` in `board/domain.mjs`). It links related tasks to each other without asking.

### Owner's block

- Unblock, Done and Merge in the open task's action row ask first, through `B.confirm` (`confirmTap` in `board/public/app-cards.js`). Block opens its sheet instead, and Build starts at once.

### Blocked

- While a task is blocked, these waits on the orchestrator are kept off its list and owed from the block's end: unplanned, refused, resuming, unblocked, unowned, calls, checking and land-fix (`holds: ['block']` in `board/wait-kinds.mjs`). What the owner wrote or tapped is owed all the same.
