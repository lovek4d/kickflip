# An unread request re-wakes the orchestrator in 1 minute, and Stop names it

Superseded in its timing by [the owner's acts remind in a minute, the rest in ten](2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md): the minute covers every act of the owner's until it is answered, read or not, and there is no separate clock. Stop still names what is unread.

[Requests arrive as a signal](2026-11-18-1300-requests-arrive-as-a-signal-and-inbox-read-hands-over-the-words.md), so a request the session never read sits waiting… with only the one signal line to prompt it. The 15 minutes a wait nobody picked up goes between wakes ([nothing waiting on the orchestrator is missed](2026-11-05-2358-nothing-waiting-on-the-orchestrator-is-missed.md)) is too long for the owner's own words (T-561, t561-rewake).

**Unread is an unpicked request wait.** The waits that hold an owner's request are `REQUEST_KINDS` in `board/domain.mjs`: a reply on a task and a New task's intake. One with no pickup is one no `inbox read` has handed over, since the read is what stamps it.

**A 1-minute re-wake, on its own clock.** `waitsStep` wakes an unread request `REQUEST_REWAKE_AFTER` (1 minute; it began as 2 and the owner asked for 1 on 11/30) after its last wake, not 15. It ignores the board-wide reminder clock and leaves it alone: it neither waits for that clock to open nor resets it, so a request nobody reads every minute doesn't starve the 15-minute waits of their reminder. Read, it keeps the hourly re-wake of a picked wait, unless its turn ends with no answer ([a message read and not answered reminds a minute after the turn ends](2026-12-24-0036-a-message-read-and-not-answered-reminds-a-minute-after-the-turn-ends.md)).

**Stop names them.** `/api/working` also lists `unread`, each request wait with no pickup, and `hooks-plugin/hooks/watcher-stop.mjs` blocks the turn's end naming each with `board.mjs inbox read`, beside the watcher and Working-on-it checks. It blocks at most once a turn as before.

**Not done here.** An answer, a question, an overnight triage and the board's other waits keep their 15 minutes: only the kinds inbox read hands over are unread in this sense.
