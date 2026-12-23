# A split's slice gets its own ticket

Status: accepted

lovek4d/kickflip#1623. A ticketed task on a Linear board was split into four, and each slice was linked to the
parent's ticket by hand. A task's branch is named by its ticket (`board/worktree.mjs` boardBranch), so the four shared
one branch: the second build was refused, and the hub, which finds a hand-opened PR by that branch
(`hub/github.mjs` linkHandPRs), put the first slice's PR on all four. The owner picked a ticket per slice over a
branch rule (`<ticket>-<task id>`), so a branch and a PR stay one task's and boardBranch is unchanged.

- **A ticket is one open task's on its board.** `board/task-ticket.mjs` assignTicket, the one way a ticket is made or
  linked, refuses to link a ticket another open task on the same board holds (`board/shared-ticket.mjs` holderOf),
  naming that task. A closed task's ticket can be linked again. A task on another board may still share it
  ([A shared ticket waits for every board's open task](2026-12-10-2319-a-shared-ticket-waits-for-every-boards-open-task.md)).
- **A slice's ticket is part of its Parent's.** A slice (`item split`, or `--parent --split`) is stored with
  `split: true`. Its ticket is still made when it goes ready
  ([Tickets are made at ready](2026-11-10-1600-tickets-are-made-at-ready.md)), so a slice that never builds gets none,
  and is filed as part of its Parent's ticket: on Linear a sub-issue (`parentId`), on GitHub an issue whose body opens
  "Part of #n.".
- **The Parent's ticket closes with its last slice while the Close switch is on.** A split close keeps the Parent's
  ticket open (changeItem's keepsTicket). When a slice closes and every slice of its Parent is closed,
  `closeSplitTicket` moves the Parent's ticket to Done under the usual assignee policy, with its line on the Parent's
  thread, then weighs the Parent's own Parent the same way when it is a slice too. With the switch off, the Parent
  comes back to In Review and the owner's Done closes its ticket
  ([A split's ticket waits for Done unless the Close switch is on](2026-12-23-0156-a-splits-ticket-waits-for-done-unless-the-close-switch-is-on.md)). This does not rely on Linear's team setting that closes a parent with its
  last sub-issue; where that is on, the move finds the ticket closed and does nothing.
- **Cleaning up tasks already sharing a ticket.** `item set --new-ticket` on a task whose ticket another open task
  holds gives it one of its own, part of the shared one, so its branch is its own. `item set --unpr <n>` takes a PR off
  a task; one left In Review with no PR, push or verified build goes back to Todo. Give the task its own ticket first:
  while it shares the branch name, the hub finds the PR on it again.
