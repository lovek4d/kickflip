# On Assigned, the mirror posts only to the owner's issues

Status: accepted (lovek4d/kickflip#2070)

Amends [A board can mirror each task's thread on its Linear issue](2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md).

## Context

The mirror posted the thread of every open task with a Linear issue, whoever the issue was assigned to. The owner: "Does mirror linear respect assigned vs all?" It didn't, so a task made from a teammate's issue posted its whole thread there. Asked which issues it should post to, they picked "Follow Pull in issues".

## Decision

- **Pull in issues decides what the mirror covers.** On Assigned, only the issues assigned to the owner, who is the Linear key's user, as in the pull. On All or Off, every open task's issue.
- **An issue it doesn't cover is as with the mirror off, for everything.** No thread line posts there, a reply posts back only to a comment naming kickflip, and the owner's own comment counts as their word only when it names kickflip. One function answers for all three, `mirrorCovers` (`board/linear-store.mjs`).
- **The assignee comes with a read the poll already makes.** The read of the tickets' states for [Backlog and Todo](2026-12-22-0510-a-linear-ticket-and-its-task-follow-each-other-between-backlog-and-todo.md) carries it, now first in the beat and, on a board on Assigned with the mirror on, for every open task rather than the ones in Todo.
- **The poll stores whose each issue is**, in `data/linear-comments.json` `mirror.mine`, since a reply is written in a process that reads nothing from Linear. A task it has not read yet isn't covered, so its reply queues and is not lost.
- **An issue the mirror comes to cover is mirrored from then on**, by a new assignee or by Pull in issues moving to All. What was written before never posts late. One reassigned from the owner stops.
- **When the assignees can't be read, a board on Assigned sits the beat out**: it posts no thread line and hears no comment, its marks stay put, and the next beat that reads them takes both. Hearing waits too, because whose the issue is decides whether a comment is the owner's word and how its reply goes back. Replies already queued still post.

## Consequences

- An issue changing hands counts from the next poll, 15 seconds while the owner is present and 30 while away. Lines written between the last poll and the one that sees it leave the owner don't post.
- A reply written in that gap, to a comment heard while the issue was the owner's, doesn't post either.
