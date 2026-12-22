---
status: accepted
---

# createItem owns a task's first notes

Amends [a task's notes lead with Original task, Orchestrator triage and Working notes](2026-12-01-1706-a-tasks-notes-lead-with-original-task-triage-and-working-notes.md), whose Original task was written at triage, and [item add writes the lead sections and names the source task](2026-12-04-2300-item-add-writes-the-lead-sections-and-names-the-source-task.md), which left the tasks the board files itself or by another command in the plain shape.

Several paths made a task and wrote its first notes, each in its own way: `item add` led them, an ask waited for its triage, and a reviewer's Slack request, a pulled issue, an upstream merge and an architecture review never got the sections. Owner, on #1862: "look for higher level solution, codebase design skill", and to "Should a new ask get its lead sections when it's filed, or at triage as now?": "When it's filed, through the same createItem".

Decided:

- **One write makes a task on a board.** `createItem` (`board/create-item.mjs`) gives it its ticket and key, writes its notes and adds it to its item file. `cards.mjs` `fileItem` runs the checks before it and posts the lines after it, for every command and poll that files a task; `asks.mjs` does the same for an ask, which must never be refused for a check meant for an agent's command. A new board's onboarding tasks are written with the board, before there is one to file them on.
- **A caller says where the task came from, and createItem words it.** The source is one of: an ask (who asked, when, their words), a ticket, the task it was filed from, a Slack message, or the board, with why it made the task. On a board, `item add`'s flags name the source; its `filed` turns on only the checks an agent's filing owes.
- **An ask is led as it is filed.** `item triage` fills in Orchestrator triage and the new title, and leaves Original task as it was. The notes an ask came with are under Working notes from the start.
- **An edit to a New task's ask rewrites its Original task,** with its title, as triage used to read the latest edit. Once the task is sorted, its Original task stays.
- **A pulled issue quotes what the poll read,** its title and link, with no second fetch: the pull holds the tickets lock, and a request for each issue would hold it that much longer.
- **A Slack request's words travel** to a task filed from it, as an ask's and a ticket's do.
- **An open New task filed before this** is led by its triage, as before. No other notes are rewritten.

A command that names an archived task puts that task back in its item file. `item add` and `item set` load the file before that and save it after; the save merges what was written in between ([concurrent board writes merge instead of overwrite](2026-11-04-2030-concurrent-board-writes-merge-instead-of-overwrite.md)), so the task stays. Tests now hold that for each flag that names a task, and the order of loading is unchanged.

Considered:

- asks through the checks of `item add` as well. An ask is someone's message, already sent: its links were checked as it was written, and a refusal would lose it.
- a module above `createItem` for every new task. It would only pass its inputs on.
