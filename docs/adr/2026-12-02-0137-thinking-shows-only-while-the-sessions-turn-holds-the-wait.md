# Thinking shows only while the session's turn holds the wait

Status: accepted (#1317); its "no turn while the watcher listens" is amended by [a card reads thinking when worked while the watcher listens](2026-12-02-1000-a-card-reads-thinking-when-worked-while-the-watcher-listens.md) (#1334); its held waits are replaced by [the orchestrator works on one topic, and its line releases it](2026-12-14-2330-the-orchestrator-works-on-one-topic-and-its-line-releases-it.md) (#1651), where the turn only marks a topic in the background. Amends [a card reads thinking from its event's delivery until the orchestrator writes](2026-11-15-1700-a-card-reads-thinking-from-its-events-delivery-until-the-orchestrator-writes.md) and [each lane is a queue for the orchestrator](2026-11-04-2300-each-lane-is-a-queue-for-the-orchestrator.md).

## Context

The owner, on #1254: "Live status should only be when the orchestrator is actually engaged with the waits. Matter of fact the live status should always reflect that". An audit of the board's live readings found:

- A wait's `picked` is the session's first write on the card after the wait opened, and it never clears. A card whose wait one line doesn't close (a calls wait, an answer acted on by a command, a stale review) read "• orchestrator review" for hours after the session moved on.
- One write meant opposite things: it ended "thinking…" (the card's next write) and started "orchestrator review".
- An idle session or a watcher that isn't listening cleared `working` only, so "orchestrator review" stayed.
- A checked card with no wait (stalled, or its call put to the owner) always read "• Orchestrator review".
- Only waits borne by an event had a pickup stamp. Derived waits (staging, calls, checking, stale, brief, limbo) had only the write.

The owner asked: "Why not drop orchestrator review in exchange for thinking?" One engaged reading is enough.

## Decision

- **The session's turn** runs from when its watcher last started listening, while that watcher has exited on an event (data/watcher.json `{since, exited_at}`, domain.mjs `turnOf`). While the watcher listens there is no turn. A board with no watcher record has no bound.
- **A wait is held** from its first pickup in the turn after it opened: its own pickup (an event's handover or working mark), a handover of any of its card's events, or the session's write on the card (a thread line, a command, a verify, a builder start). Each wait carries `held`. A card with a wait reads thinking… while one of its waits is held, counting from the first. Otherwise it reads waiting for orchestrator, with how long it has waited. A card with no wait reads thinking from a handover in the turn until its next write, as before. "Orchestrator review" is no longer a status line; the phase strip still names the step.
- **The thread reads the same signal.** An owner's message, a tap's status line that started a wait, a builder's unverified calls, a New task's ask and another board's question read thinking only when picked up in the turn (`pendingState`'s `turn`). The page's thread request reads the watcher record for it.
- **A checked card with no wait** no longer says an orchestrator is on it: it reads its Next, or thinking while the turn holds it.
- **Not listening or idle** (withHub) still reads nothing as thinking.
- **`picked` stays the first pickup ever.** It paces wakes (waitsStep: an hour after pickup, sooner before), feeds waits history and the hub's session check, and prints as "picked up" on the watcher's waits lines, which print at a wake, before the turn has picked anything up. A turn-bound `picked` would read every long-open wait unpicked at each turn's end and wake the session again at once.
- The build's cache key includes watcher.json's stamp, so a watcher's start or exit rebuilds the board.

## Consequences

- The thinking count starts at the turn's first pickup, not the wait's first ever.
- The session should relaunch its watcher once it is done with a wake's waits: from then on its cards read waiting.
- The 2026-11-17 amendment, thinking ending at the next handover, is replaced by the turn's end. A mid-turn `inbox read` no longer ends another card's thinking.
