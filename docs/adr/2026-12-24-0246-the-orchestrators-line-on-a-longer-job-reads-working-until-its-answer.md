# The orchestrator's line on a longer job reads working… until its answer

Status: accepted (lovek4d/kickflip#1961). Amended by [One line runs from an agent's brief to its merge](2026-12-26-0430-one-line-runs-from-an-agents-brief-to-its-merge.md): the kept line reads thinking…, since working is an agent's. Amends [the orchestrator works on one topic, and its line releases it](2026-12-14-2330-the-orchestrator-works-on-one-topic-and-its-line-releases-it.md) and [every card the orchestrator takes up is answered before it moves on](2026-12-21-0810-every-card-the-orchestrator-takes-up-is-answered-before-it-moves-on.md).

## Context

On a longer job the orchestrator first says what it is going to do, then goes on. That line answers the owner's message, so its thinking… ends, and nothing in the thread said that work continued: a task held with `--keep` showed only on its card, as thinking…. `item set --working "<words>"` could word the card, one more command to run beside the line that already said the same. The owner: "how about just plain working? no explanation".

## Decision

- **A line or reply posted with `--keep` reads working… in its own footer**, orange with the working dot, counting from the line. Its card, closed and open, reads a plain working… too, in place of a newer message's blue thinking…, as orange comes before blue. The owner picked this over one row at the end of the thread.
- **topic.json gains `kept_at`**, when the command that posted the line began. `kept` still says that no answer is owed. A read of new words there drops `kept` alone, so the line goes on reading working… while the new message reads thinking… below it, from its read.
- **What ends it:** the orchestrator's next line there without `--keep` (one that leaves another message unanswered too), an agent's start there, `item set --let-go`, a `--keep` on another task, and the end of the session's turn. A second `--keep` on the task takes working… from the first line. While the session is idle or not listening it isn't shown.
- **An agent's start** is its brief, or the run's own `builder start`, so a build the board launches ends it as well.
- **The turn's end is the Stop hook's:** when it lets the turn end, `releaseKept` empties the topic. The line stands as it is, and a message still unanswered reads waiting….
- **`item set --working` goes**, with the topic's words. `--working ""`, which let go of a task, is `item set --let-go`.

## Consequences

- A `--keep` on another task takes the topic from the first. Before, it left the topic where it was, and the second line would have read nothing.
- `--keep` no longer holds a task from one turn to the next: a job left in the background is taken up again by whatever wakes the session.
- A turn that ends without its Stop hook, such as an interrupted one, leaves the topic held. It isn't shown while the session is idle, and the next turn's end releases it.
- A board's row in the sidebar still reads thinking while its orchestrator is at work, whichever word the task reads.

## Considered

- **One working… row at the end of the thread.** It stays in sight when the owner writes again, but it sits away from the line that says what the work is.
- **The mark on the stored thread line.** Each way it ends would then have to find and rewrite that line. The topic is one record, and a reply is a file of its own.
