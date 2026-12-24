# A status line shows its full text

Status: accepted, 2026-12-22 (lovek4d/kickflip#1891). Amends [a status line too long is refused at write, through one length rule](2026-11-12-2350-a-status-line-too-long-is-refused-at-write-through-one-length-rule.md): the lines the board words itself have no limit. Replaces [a long status line clamps at four lines](2026-12-10-1125-a-long-status-line-clamps-at-four-lines.md).

Amended by [a message between agents shows its summary, and a status line's length is asked for, not enforced](2026-12-24-1230-a-message-between-agents-shows-its-summary-and-a-lines-length-is-asked-for.md): words an author writes are no longer refused past a limit, a question's text aside, and a message between agents folds under its summary.

## Context

The owner: "Status lines in threads should never truncate, always show full text."

Two things cut them. The board held the words of its own lines to 100 characters, shortening a path to its last part and then ending in an ellipsis; most kinds kept the whole text in `detail`, folded under the cut words, and the rest lost it. The page clamped words past 160 characters at four lines, with Show more.

## Decision

- **A line the board writes says its inputs whole**, whatever their length, line breaks kept. A path still reads from `~` in the home folder. Only an empty line is refused.
- **Words an author writes keep their limit.** A progress detail, the ready check, an owner step and a question's text are refused past it, and never cut.
- **The page draws every status line whole.** Nothing clamps, and a long path wraps. Messages keep their Show more.
- **A line folds its detail only when that says more than the words**: a run's output, a denied call, what to do about a folder left behind, a refused title's whole refusal. The line stores which, as `fold`, when it is written. A folded run's output still keeps its last 2,000 characters.
- **A line stored before `fold` was is drawn whole where it can be.** When its kind's words are one fixed lead and then the detail ("Resumed: ", "Not merged: "), it is drawn from those two. Nothing looks for an ellipsis in the words.
- **The router's reason is kept whole.** Haiku is still asked for 76 characters, but a longer reason is no longer cut on the "Routed here from Slack" line.
- **A refused start reads on one line** on its card and in the orchestrator's waits, its line breaks as spaces, because each wait is printed as one line.

## Left open

- An old line whose lead names a ticket, a PR or a release keeps its cut words over its folded detail: the lead was stored only inside the cut words.
- An old line of a kind that kept no detail stays cut. Its text is gone.
- Threads get longer. An audit of which lines run long, and why, comes after this.
