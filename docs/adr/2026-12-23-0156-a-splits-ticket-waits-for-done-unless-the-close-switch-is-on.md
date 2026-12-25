# A split's ticket waits for Done unless the Close switch is on

Superseded in part by [a split only splits, and each switch does its own half](2026-12-25-0240-a-split-only-splits-and-each-switch-does-its-own-half.md): with the Close switch off the Parent stays open for the owner's Done, so none comes back to In Review.

Amended by [every close goes through one place, which stores why](2026-12-25-2330-every-close-goes-through-one-place-which-stores-why.md): a Parent whose every PR closed unmerged reopens like any other task.

Status: accepted, 2026-12-23 (lovek4d/kickflip#1909). Changes "The Parent's ticket closes with its last slice" in [a split's slice gets its own ticket](2026-12-14-0350-a-splits-slice-gets-its-own-ticket.md).

## Context

The board closed a split Parent's ticket by itself when its last slice closed, whatever the Close switch said. A close the tracker refused was never tried again. The owner: "Original ticket should get flagged to be closed, not closed automatically unless the auto done/close setting is on."

## Decision

Once every slice of a Parent in Done is closed (`board/task-ticket.mjs` closeSplitTicket):

- **Close switch on:** the Parent's ticket closes. If the tracker refuses, the thread says so once, the Parent stays marked in `data/split-closes.json`, and the hub's check tries again.
- **Close switch off:** the Parent comes back to In Review with one line, and waits for the owner's Done, which closes its ticket as any Done does. Its ticket isn't touched before that. It is the board's own reopen, so it blocks no task that waited on it and starts no builder.
- **Only a Parent whose ticket Done would close comes back** (`tickets/tickets.mjs` doneCloses): the ticket is open, and kickflip's or the owner's. With no ticket, a closed one or someone else's, it stays Done. When the tracker can't say, the Parent stays marked and the hub's check asks again.
- **A slice that was reopened is open** until it is Done again. So a slice that is itself a Parent, and came back, holds its own Parent until the owner's Done.
- **A Parent already out of Done is left alone.** Its own Done closes its ticket, with the switch on too.
- **What was stopped is weighed again from the start** on the hub's check, and ends as the switch says then.
- **A pulled Parent's Done closes its issue as completed.** A pulled task that nothing built closes as "not planned" ([a pulled task's won't-do closes its issue](2026-11-28-0400-a-pulled-tasks-wont-do-closes-its-issue-and-an-issue-closed-upstream-closes-its-task.md)), but here its slices did the work, so the Parent keeps `parts_done`.

## Left out

- A Parent whose every PR closed unmerged shows in Done whatever lane it is stored in, so it can't come back. It stays Done and its ticket stays open.
