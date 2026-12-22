---
status: accepted
---

# A task's notes lead with Original task, Orchestrator triage and Working notes

Amended by [createItem owns a task's first notes](2026-12-22-1146-createitem-owns-a-tasks-first-notes.md): the board writes the sections as it makes the task, and `item triage` fills in Orchestrator triage.

Amends [the board owns a card's notes file](2026-11-09-1100-the-board-owns-a-cards-notes-file.md) and, for one section, [agents read the card's thread and notes stop copying it](2026-11-18-2330-agents-read-the-cards-thread-and-notes-stop-copying-it.md).

Owner, on #1308: "notes should lead with a section: > Original task <user new task input> > Orchestrator triage <some small summary of the orchestrator's understanding> > Working notes <everything else the orchestrator decides to save for the task> open to workshopping or more sections that would be useful"

Notes were whatever sections the orchestrator headed, in the order written: a reader found the ask only in the thread, and the orchestrator's first understanding only if it happened to write one.

Decided:

- **`item triage` writes the lead.** It needs `--summary "<understanding>"` (`--fold-into` takes none) and makes the task's notes:
  `# <title>`, then `## Original task`, `## Orchestrator triage` holding the summary, and an empty `## Working notes`. The notes file the board seeded with the ask's title as it filed the card is replaced; nothing else could have written it, since writes refuse a task in New.
- **Original task is the first ask, verbatim, and the board's alone.** The ask's words (its last edit, if the owner edited it) are quoted line by line under who asked and when: "Asked by the owner", "Asked on Slack by <name>", or "Filed by" the orchestrator, a task's builder or planner, or a schedule. Later owner messages stay in the thread. This is the one copy of the thread in notes; it is the ask the task answers, so a reader starts from it.
- **Append only, into a section.** `item notes --heading <h> --file <draft>` (or `--section working`) appends `### <h>` at the end of Working notes; `--from` folds there too. `item notes --section triage --file <draft>` appends a paragraph stamped `**MM/DD HH:MM**` at the end of Orchestrator triage, so a revised understanding adds beneath the first. Nothing writes Original task after triage.
- **Headings stay inside their section.** A draft's own headings, outside code fences, are pushed down by the section's depth (three levels under Working notes, two under Orchestrator triage, at most `######`), so a folded task's `## Plan` can't end Working notes early.
- **The board's own sections nest too.** Briefs, Ready lines and the orchestrator's Answers go through the same append, so they are Working notes sub-sections. The brief round count reads `##` and `###` Brief headings.
- **Triage is not the investigation.** The lead notes don't stamp `triaged.investigated_at`; the investigate wait still ends at the first `item notes`.
- **Older notes keep their shape.** Notes with no `## Working notes` heading take `## <heading>` sections as before, and `--section triage` is refused on them. Tasks are not rewritten.
- **No Decisions, Open or Deliverables sections.** Settled answers live in the task's questions; a summary of them goes in Working notes when useful, never a copy.
- **Plain markdown.** The Notes page renders the file as before; the sections carry the structure until a later UI cements it.

Considered:

- the triage section as the orchestrator's first `item notes`. Leaves a task with no triage when the orchestrator skips it, and the first notes write ends the investigate wait;
- replacing Orchestrator triage on a revise. Notes are append only on principle; the stamped paragraph keeps the first reading.
- a label over free `##` sections instead of one Working notes section with sub-sections. The owner picked the nesting.

Not covered: a task `item add` files directly with `--notes` skips triage, so its notes keep the plain shape.
