# A skill runs as a reader, and a report that fits a message shows in the thread

Amends [a /name runs a Claude Code skill beside the work](2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md) (the run's kind, where its answer goes and whom its end waits on) and [research and review are one reader agent](2026-12-23-0100-research-and-review-are-one-reader-agent.md) (what a reader's thread line shows), and adds a report to what counts as a message in [rules for threads, questions and prototypes](2026-12-25-1609-rules-for-threads-questions-and-prototypes.md).

A typed /name ran as a kind of its own, `skill`. It had no notes, no activity to follow and no Stop, its answer was a message of any length, and nobody but the owner was told it had ended, so a finding in it waited until the owner asked for something. A reader had all of that and did the same work: read, change nothing, say what it found. But a reader's report was always behind a link, even when it was two sentences.

The owner (12/25), asked who reads a finished skill: the orchestrator reads every one. Asked where an answer goes: short in the thread, long behind a link, and "would like this to be formalized across reader and skill. whatever is used to determine show more in a thread message should also be the limit for when a reader or skill report becomes an MD linked in the thread".

## Decision

- **The kind `skill` goes.** A typed /name is a `reader` whose brief entry names the skill (`skill`), so it gets the reader's row, notes, activity, report and wait. What sets it apart follows from that field: its prompt is `/name <words>` with the board's instructions in its system prompt, the edit tools are denied, it may ask the owner questions, it always runs beside the work, and it needs no brief from the orchestrator. A reader the orchestrator briefs with `--skills` is a plain reader.
- **Skills take turns with each other, not with readers.** One skill and one briefed reader can run on a task at once, so neither the owner's tap nor the orchestrator's brief waits for the other.
- **Every reader and skill posts one report** with `report post`, stored whole with its run. A short one is a report too.
- **One limit decides how a report shows.** A thread message shows 16 rendered lines, then Show more (`MESSAGE_LINES` in `ui-threads.js`). A report that fits is drawn whole in the thread, headed by its agent's name; one that would need Show more is the one line that opens it, "/name's report →". The page measures it as it measures a message, at the width it is drawn at, and again when that changes. Nothing stores short or long and nothing counts characters.
- **A report counts as unread**, as a message does, and as one of the messages an open task shows, whichever way it shows.
- **The orchestrator reads every finished skill.** The ended run waits on it as a reader's does: fix or file what is clear, ask about the rest, or say in one line that nothing needs doing. It doesn't repeat a report the owner has already read. An owner's skill starting is no answer to another run's wait, and a wait names each run that ended since the orchestrator last answered, so two that end together are both read.
- **A run that ends with no report reads failed**, a red row and a fault line, for a reader and a skill alike. A skill that asked the owner something and posted nothing isn't failed; it still waits on the orchestrator.
- **The owner can stop a running reader or skill** with Stop on its row in the thread, which confirms first. The thread then says "You stopped /name". A skill owes nobody anything after that; what a briefed reader was asked goes back to the orchestrator, as when the orchestrator stops one.

## Consequences

- Records and lines of the kind `skill` still draw, `skill` being a past kind as `research` and `reviewer` are. A finished one waits on nobody, as it did. One still running at the update keeps `answer post`. A migration turns each stored brief and queued launch of the kind into a reader's.
- A thread carries the whole text of each report posted in it, since only the page knows whether it fits.
- The same report can be a message on a desktop and a link on a phone, where its lines are shorter.

Amended by [the owner stops any running agent, and it stays stopped](2026-12-26-0500-the-owner-stops-any-running-agent-and-it-stays-stopped.md): every running agent's row has the stop, and a reader the owner stops gives no request back.

Amended by [a skill that makes a page hands it back as a visual](2026-12-31-1512-a-skill-that-makes-a-page-hands-it-back-as-a-visual.md): where a skill makes an HTML page, the run places that page and posts no report.
