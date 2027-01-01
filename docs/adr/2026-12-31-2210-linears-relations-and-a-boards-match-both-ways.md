# Linear's relations and a board's match, both ways

Status: accepted (lovek4d/kickflip#2311)

Adds to [A board can mirror each task's thread on its Linear issue](2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md).

## Context

A board on Linear kept its Related to, Blocked by and Parent to itself, and never saw a relation made in Linear. The owner asked for both ways, and answered how each gap between the two should go.

## Decision

- **What matches.** Related to and Linear's related, Blocked by and Linear's blocks, Parent and Linear's parent issue, whatever kind of Parent it is. Only between two issues that tasks of the board are on. Blocked until, the owner's hold and a link to a task with no Linear issue stay on the board, the last until that task gets its issue. Linear's similar never comes over.
- **When.** On each of the hub's GitHub polls, while the board's Mirror Linear issues is on. The relations come with the one read of the project's open issues that the pull, this and the upstream close now share. Issues with more than five relations either way, and those of open tasks that read missed, take one more query.
- **Each side is compared with what both last had** (`tickets/relation-compare.mjs`). A relation on one side alone is new when they hadn't shared it, and is added to the other; when they had, it was taken off, and goes from the other too. The record is `mirror.relations` in the board's `data/linear-comments.json`, so it ends with the mirror, and a mirror that starts again only adds.
- **A removal in Linear counts only when both its issues were read open and whole.** A failed read, one that got part of an issue's relations, and an issue that closed each remove nothing. A Done task drops its blockers on the board, and they stay in Linear.
- **An issue has one parent.** Where the two sides differ from the start, both stay. Once they have agreed, the side that changes wins.
- **Two issues hold one relation in Linear as far as we rely on.** Its schema says a new relation replaces a conflicting one between the pair, and not which conflict. So a Related to beside a block, and either beside a duplicate, is left as it is on both sides.
- **On Assigned, a relation is written only between two of the owner's issues**, since it shows on both. Reading has no such limit.
- **Lines.** A link read from Linear leaves the lines any link does, on both tasks, by the hub, and wakes no one. A Parent taken off in Linear, which no link line tells, and a relation one side refuses, such as a circle of blockers, say so on both tasks with a `linear-relation` line, the refusal once.
- **The board's own item set makes each change**, so a blocker from Linear holds a task as any blocker does, and its end is any block's end. A link waits while the owner waits for a reply on either task, as the orchestrator's own links do.
- **A duplicate in Linear waits for the orchestrator.** Its two tasks get a line, and the orchestrator is woken once, by `linear-duplicate`, to fold it with `item replace` or keep it. The upstream close passes over the task while the mark stands, since its issue is closed as a duplicate and not as dropped work, and closes nothing on a poll that couldn't read the relations.

## Consequences

- With the mirror on, the open-issue read costs about 3,200 of the 10,000 points Linear allows a query, some 190,000 an hour of its 3,000,000.
- A Related to that stood beside a block is written to Linear again once the block goes, even if it was taken off there meanwhile.
- No board on this host used Linear as this was built, so it was tested against a stand-in written from Linear's schema.

## Considered

- The hub folding a duplicate by itself, which the owner first picked. They then chose the orchestrator, since someone reads both tasks first, which catches a wrong mark in Linear.
