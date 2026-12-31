# The board lists the older tasks a new one may replace, at filing and each night

lovek4d/kickflip#2064. Changes two things in [a new task is triaged in one command before it is investigated](2026-11-15-0730-a-new-task-is-triaged-in-one-command-before-it-is-investigated.md) and [triage runs once overnight on cards waiting on your answers](2026-11-04-1900-triage-runs-once-overnight-on-cards-waiting-on-your-answers.md): how likely related tasks are found, and what the night does about Todo.

Amended by [a task is split only when the owner asks](2026-12-31-1202-a-task-is-split-only-when-the-owner-asks.md): filing also asks to fold the new task into an unstarted one of the same feature or fix.

## Context

An audit the owner asked for found old tasks in Todo that newer ones had made unnecessary, and asked why neither filing nor the nightly triage had caught them.

- Filing named likely related tasks only for an ask, never for a task the orchestrator files itself, which is how most of the replacing ones came. It asked only whether the new task was a copy.
- The list compared titles by the words they share. Of ten pairs from the audit where a newer task replaced an older one, taken as the board stood when the newer was filed, it listed 3.
- The night's step asked for clear duplicates and doubts, so a task that was done or covered went unreported.

## Decision

**One measure of likeness** (`board/likeness.mjs`), for all three lists. A task's words are its title's, counted three times, and those of its notes' Original task and Orchestrator triage. An Original task that quotes the task it came from is left out, as it would make every task from one parent alike. Each word weighs more the fewer tasks hold it, and two tasks compare by cosine. On the audit's ten pairs it lists 7, each among the first three; the three it misses came 16th, 20th and 75th. With the quotes left in it also lists 7, one of them 9th. The sample is small, and some triage sections may have been edited since filing.

**At filing,** `item add` prints up to ten open tasks most like the new one, and the intake wait names the same. Both ask which of them the new task makes unnecessary. Nothing is refused or held up.

**`item replace <old> --with <new> --text "<why>"`** records it: it links the two, writes "Replaced by" with why on the old task and lights its Done. A staged or ready one leaves that phase, so nothing builds it. With Auto close on it closes, unless that switch may not close it. It is refused while the old task has an open question.

**Each night,** the triage's step sends the orchestrator to `triage list`, which prints every Todo task on a line with the open tasks most like it and what landed since it was filed. It reads the list once, and opens threads and notes only where something looks related. It asks about tasks that are done, covered, out of date or the same work. Its doubts go in its reply. No other agent runs, no code is read, and the check adds no night of its own.

**`item keep <task> --with <other>`** stores the owner's choice to keep a pair, as `kept_with` on the task, and the list marks the pair kept on both.

**A likeness only lists.** Nothing closes, links or is asked because two tasks look alike: the orchestrator reads both first. A yes to a question closes nothing by itself: only the owner's Done or Auto close does.

## Consequences

- The list is a command's output, not the wait's own words. Todo changes all day, and the watcher prints a wait again whenever its words change, so a list in the wait would be paid for again and again.
- On the board that asked for this, 96 Todo tasks made about 17,400 characters, some 4,800 tokens by estimate, in under a second. The tasks' own lines are over two thirds of it.
- An archived task holds no links, so one named as the replacement is in the line alone.

## Considered

- A few tasks a night, longest unchecked first, read by a separate reader, with the date of each check stored. The owner asked for a quick look over all of them, with no other agent.
- A question's option that closes the tasks it names. The owner taps Done on each unless Auto close is on.
