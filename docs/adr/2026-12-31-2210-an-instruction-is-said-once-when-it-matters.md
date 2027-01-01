# An instruction is said once, when it matters

lovek4d/kickflip#2305. Amends [A builder's brief leaves out what is enforced](2026-12-24-1757-a-builders-brief-leaves-out-what-is-enforced.md) and [A builder writes scratch files from the shell](2026-12-31-1521-a-builder-writes-scratch-files-from-the-shell.md), and [The standing words print once while a context lasts](2026-12-25-0242-the-standing-words-print-once-while-a-context-lasts.md).

A builder's brief was about 3,210 tokens, read again on every step. Much of it spelled out how to call each of the board's tools, which the tool's own description says. Builders do read those: of the newest 60 builder logs, 40 looked tools up before using them, most of them the whole set in one search. What an agent can't do is look up a tool it was never told of.

So an instruction has one place, by when it is needed:

- **The brief says when to use a tool, by its name.** How to call it, what it prints and what it refuses is the tool's description (`use` in `board/brief-commands.mjs`). The commands every run makes, and those whose values only the brief knows, stay whole: the start, progress, notes, thread, `test` and the finish.
- **What comes up on some runs is said by the command that meets it.** A refused land names the rebase that resolves its conflict (`rebaseOnto` in `board/land.mjs`). A wait on an ask half an hour old says to hand back with it (`board/builder-asks.mjs`). `turn` says what isn't heavy, and `visual add` names the page to copy.
- **An agent with no board tools keeps every line whole,** since it reads no descriptions.
- **The brief still says that words printed as "New on <task> while you build" are instructions.** They arrive inside a command's output, where an agent is right to doubt them.
- **Rules on stopping, pushing, edits and what only the owner does stay in the brief.**
- **A prototype's brief is unchanged:** the owner is happy with how it works.
- **A builder resumed to land isn't told again** how to read the thread or write a commit: its own session holds both. A fresh lander is.

The orchestrator is told its instructions the same way:

- **The steps waits share are said once while its context lasts.** A wait's `how` lists the parts of its next step that other waits share. The watcher prints each the first time and leaves it out after, naming the command that prints the wait whole. This held for the staged task's and the calls waits, and now holds for intake, investigate, brief and report waits too. A part is kept by its words, not by the kind of wait, so a line that several kinds of intake share is said once, and a reworded one prints again.
- **What is a task's own always prints:** the related tasks, the report's file, who asked, and that the owner tapped Start, as that changes the triage.
- **What to do while Auto start or Close is on is a standing word only while it is on** (`WHILE_ON` in `bin/standing-words.mjs`). A session that is running as the owner turns one on is told the instruction on its next wake, and `no longer: …` once it is off. The skill said both lines to every board.
- **The moves on a finished task are named by the reply wait** in Review and Done. The skill keeps the rule on which moves are the orchestrator's.

**A denied edit is asked about, not redone.** The brief said to redo an edit auto mode denied with Edit or Write, while the denial says not to get the same thing done another way, and two builders stopped on the clash. The denial wins. The worktree guard's refusal of a shell edit is a different thing: there, Edit or Write is still the right way.

| tokens, at four characters each | before | after |
| --- | --- | --- |
| builder | 3,213 | 2,011 |
| grill | 1,777 | 1,501 |
| reader | 1,237 | 1,000 |
| reader whose report is a page | 1,475 | 1,221 |
| builder resumed to land | 770 | 525 |
| prototype | 2,275 | 2,275 |

**Checked a week on** (from 1/7): refusals and hand-backs a build, against the week before, as a wrong cut once raised refused shell writes from 0.37 to 1.38 a build. What a rise points to goes back in the brief.

Considered:

- Moving the steps of a run to the MCP server's `instructions`. Claude Code does show them to a headless builder, whole, but they would cost the same there, and helpers, landers and rebase runs share the builder's server.
- Having every refusal of `builder done` say how to hand back what can't be fixed. Most of its refusals name a missing or wrong field, where that line misleads, so the brief says it in one sentence.
