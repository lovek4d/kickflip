---
status: accepted
---

# item add writes the lead sections and names the source task

Amended by [createItem owns a task's first notes](2026-12-22-1146-createitem-owns-a-tasks-first-notes.md): the tasks named under Not covered get the sections too.

Amends [a task's notes lead with Original task, Orchestrator triage and Working notes](2026-12-01-1706-a-tasks-notes-lead-with-original-task-triage-and-working-notes.md), which left `item add` tasks in the plain shape and, for the flags that name a source, [a filed task links where it came from and the tasks it names](2026-11-16-1700-a-filed-task-links-where-it-came-from-and-the-tasks-it-names.md).

Owner, picking "The board writes the title heading and a From line" for "Should item add give every new task's notes the same top, whatever the notes file holds?": "what about the sections?" Then, on #1404: "and original task can be either the user new task message or another task? filed by orchestrator should also always be from another task no?"

An `item add` task's notes were the draft as written, so their shape rested on whoever wrote it.

Decided:

- **Every task `item add` files on a board gets the skeleton:** `# <title>`, `## Original task`, `## Orchestrator triage` holding the draft or `--notes` text, and an empty `## Working notes`.
- **The draft sits inside its section.** Its opening `# ` line is dropped for the task's title, as `item triage` drops one, and its other headings outside code fences go one level down.
- **Original task is someone's own words or the source task.** A `--from-ask` filing holds the ask as `item triage` writes it. An imported ticket (`--ticket`, or an id such as `GH-<n>`) holds "Ticket <id>, <url>:" over its title and body, quoted as the ticket source gives them. Any other names its source, the `--parent` else the first `--relate`: "Split from <key>: <title>" with `--split`, else "From <key>: <title>". There is no "Filed by the orchestrator" form.
- **The words travel.** A source that came from an ask or an imported ticket has that Original task quoted underneath. A source that was itself filed from a task passes on the quote its Original task holds, unchanged, so a split of a split quotes the words once.
- **A task filed from nothing needs a source.** `item add` refuses one without `--parent` or `--relate`, naming both. A `--from-ask` filing and an imported ticket need neither, so a board's first task can be either.
- **A fold into older notes stays below its heading.** Led notes folded into notes with no lead sections are nested two levels, so the target doesn't start reading as led.

Considered:

- requiring a source of an imported ticket. A ticket is someone's own words, as an ask is, and a board with no tasks yet has no source to name.

Not covered: tasks the board files itself or by another command (`slack task`, an architecture review and its findings, an upstream merge, a pulled issue) keep their notes.
