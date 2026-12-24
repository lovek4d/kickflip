# A prototype of several takes asks which way you lean

Status: accepted (lovek4d/kickflip#1958). Supersedes [a prototype answer with no pick prototypes again](2026-11-03-1646-a-prototype-answer-with-no-pick-prototypes-again.md) and [a no-pick prototype answer starts the next round itself](2026-11-12-0100-a-no-pick-prototype-answer-starts-the-next-round-itself.md). Supersedes in part [a prototype pick is the design, and the final visual goes](2026-12-05-0100-a-prototype-pick-is-the-design-and-the-final-visual-goes.md), [an unpicked prototype is gated when a task is readied](2026-12-14-0040-an-unpicked-prototype-is-gated-when-a-task-is-readied.md) and [a moot note ends a prototype round unpicked](2026-12-04-0200-a-moot-note-ends-a-prototype-round-unpicked.md).

A prototype of several takes ended on "Which should be built?". The question had to be answered with a take: a note alone started another round and kept the task from going ready, and a pick was written into the notes as the design the build follows. The owner: "Prototype should stop getting a build it question ending. Singles can just show like a visual …, and the rest work like a grill answer, informing and not strictly conclusive". Next also read "Prototype again" on a task that had never had a prototype, since a Prototype tap on any of its questions counted as a round with no pick.

## Decision

- **The question names the choice**, such as "Where should the Scripts button sit?", with no "lean" ([what a task needs from the owner reads in a few words](2026-12-24-1140-what-a-task-needs-from-the-owner-reads-in-a-few-words.md)). The prototype agent's brief says so, and that the answer may pick one, mix parts of several or be only a note. Each option says what that take showed; a recommendation is fine.
- **An answer informs, like a grill's.** With a pick or without, it leaves the task discussing, owing the orchestrator's reply. The orchestrator writes what was agreed in the build notes, linking the take, and offers Start; the answer's wait says so in its Next. The board writes no "Picked take" section.
- **No pick is required.** An answer starts no round and holds nothing. `noTakePicked`, the `prototype_again` mark on an answer, `moot_at` on a question and the `passed-over` wait for a missing pick are gone.
- **Another round is a choice.** The owner's Prototype on the question asks for one; for a note that asks for something different, the orchestrator briefs the next round.
- **A prototype asked for and not drawn still holds the task.** While one of its questions waits on the owner's Prototype request (`domain.mjs` `undrawnPrototype`), an unstarted task reads prototyping with Next "Prototype", for a first round or a later one, and readying it or starting its build is refused, naming the question. Its round, or the owner's Start, ends that.
- **The viewer's button is a heart with no words**, outlined, and filled on the take already picked. A like is light and easy to change, where "Choose this" read as final, and the owner, shown a button worded for the lean, wrote: "none of this "I lean this way", just the heart". A screen reader hears "Like" and the take's name, pressed or not. What it does is unchanged: it drafts the pick for the question's Send. A tap on it no longer leaves the design ([the prototype selector is a pill you can drag](2026-12-24-1205-the-prototype-selector-is-a-pill-you-can-drag.md)).

A prototype of one take is unchanged: it is shown, asks nothing, and is the design the build follows.

## Consequences

- Questions already marked `moot_at` and answers marked `prototype_again` keep the field, which nothing reads.
- A task that an earlier answer with no pick was holding is free: it reads its stored phase, and a brief it already owes stays owed.
- The gate reads a question's state and no chain of rounds, so a request ends when its own question resolves.

Considered: several takes shown like one, with no question. The owner chose a question on which way they lean, so that their answer has a place.
