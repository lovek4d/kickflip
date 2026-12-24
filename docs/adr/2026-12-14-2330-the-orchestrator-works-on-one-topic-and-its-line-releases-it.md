# The orchestrator works on one topic, and its line releases it

Status: accepted (#1651); amended by [every card the orchestrator takes up is answered before it moves on](2026-12-21-0810-every-card-the-orchestrator-takes-up-is-answered-before-it-moves-on.md) (lovek4d/kickflip#1794): a command that would take another card first is refused, the turn's end is held on the answer, more commands answer, and the grey background reading (**Background** below) is gone. Amended by [reading the owner's words takes their task](2026-12-23-2011-reading-the-owners-words-takes-their-task.md) (lovek4d/kickflip#1945): an `inbox read` with no task takes one, and an answer passes the topic to the next task read. Amended by [each message keeps one stored state until it is answered](2026-12-23-2345-each-message-keeps-one-stored-state-until-it-is-answered.md) (lovek4d/kickflip#1950): the topic holds until every message read on it is answered. Amended by [the orchestrator's line on a longer job reads working… until its answer](2026-12-24-0246-the-orchestrators-line-on-a-longer-job-reads-working-until-its-answer.md) (lovek4d/kickflip#1961): a line with `--keep` reads working…, and `item set --working` is gone. Supersedes [a card marked working reads working until the next write or an hour](2026-12-10-1100-a-card-marked-working-reads-working-until-the-next-write-or-an-hour.md). Amends [thinking shows only while the session's turn holds the wait](2026-12-02-0137-thinking-shows-only-while-the-sessions-turn-holds-the-wait.md) and [a card reads thinking when worked while the watcher listens](2026-12-02-1000-a-card-reads-thinking-when-worked-while-the-watcher-listens.md).

## Context

A card's thinking… was put together from several readings: a wait held in the session's turn (`held`), a handover of any of the card's events in the turn (`thinkingFrom`), the working mark (card-working.json) and its hour cap, and pendingState's turn test on each thread message. Each was bounded differently, so they disagreed:

- A wake handed over a batch of cards, and every one of them read thinking… although the orchestrator works on one at a time.
- The orchestrator's line that answered a card left it reading thinking… until a later rebuild, or until the turn ended.

The owner asked that a thread's live status clear in the same update as the line that ends it.

## Decision

- **One topic per board.** data/topic.json holds `{key, since, text?}`, the one card the orchestrator works on (board/topic.mjs). Only that card reads thinking…, on its card line, in its thread's waiting message and in the New strip when it is a New task. Every other card reads waiting, including the rest of a wake's batch, which is still handed over as before.
- **Release.** The orchestrator's `thread`, `reply` and `item notes` on its topic release it. `--keep` on any of the three holds it. `item set --done`, `item set --working ""` and `builder verified` release it too.
- **Take.** Any other orchestrator command that acts on a card takes that card: an `item set`, a brief, a tag, a builder start, and so on. The card is taken from runCommand's `ACTS`, the same seam acted-on.json uses (commands.mjs). `inbox read <key>` takes the card. `reply <eventId>` acts on the card that the event names. `item set --working "<what>"` takes the card with the text, which then reads `working… <what>`.
- **Only the orchestrator.** Planners', builders' and reviewers' writes, and lines brought in with `--via`, never touch the topic.
- **Same update.** A release is written within the same command as the line. The board server debounces write signals (100 ms quiet, 500 ms at most), so the line and the cleared topic reach the page in one change broadcast.
- **Background.** If a topic is still held when the session's turn ends, it reads thinking… in grey (`.thinking.background`) until another card is taken or the topic is released. The turn end can be a new watcher's start or a wake (domain.mjs `topicReading`, using `turnOf`), or the session not listening or going idle (withHub).
- **The watcher's start is a told write.** bin/wait-events.mjs writes watcher.json through files.mjs `replace`, so the board server learns that the turn has ended at once, and the grey reaches the page without waiting for another write. The exit and heartbeat writes stay untold.
- **Removed.** The working mark (card-working.json, working-mark.mjs and its hour cap) is gone, along with the turn-bound `held`, `thinkingFrom` and pendingState's turn and listening branch. `picked` and the pickup stamps stay, for wake pacing, waits history and the waits lines.

## Consequences

- A topic held on a card that closes without one of the orchestrator's commands (a land, a merge) stays in topic.json until another card is taken. A Done card owing the orchestrator nothing reads no thinking, as before, so it shows nowhere.
- The rebuild key carries topic.json's stamp in place of card-working.json's (rebuild-stats.mjs `KEY_PARTS`).
- From 2026-12-02-0137, the turn bounds only which topic is in the background now. It no longer bounds which waits read thinking. From 2026-12-02-1000, a mid-watch pickup no longer starts a card's thinking unless it takes the card as the topic.
- Thinking no longer lingers on a card after the orchestrator's line: T-1284's lingering working status is dropped.
- In code the word "topic" also names the owner's question topics, so buildBoard calls this one `onTopic`.
