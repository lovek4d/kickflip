# The standing words print once while a context lasts

Amends:

- [Rules live on Settings, at hub and board level](2026-10-29-1639-rules-live-on-settings-at-hub-and-board-level.md): the watcher no longer prints the rules with every wake.
- [The watcher collapses repeat waits, and a hook refuses filtering them](2026-11-15-1930-the-watcher-collapses-repeat-waits-and-a-hook-refuses-filtering-them.md): a new wait can print by its lead, and a wake that tells standing words takes no filter at all.
- [The hub's Codex share is the only Codex setting](2026-11-01-2355-the-hubs-codex-share-is-the-only-codex-setting.md): an orchestrator isn't told the setting on every prompt.

Amended by [An instruction is said once, when it matters](2026-12-31-2210-an-instruction-is-said-once-when-it-matters.md): a wait names the steps it shares (`how`) in place of a lead, and what to do while a setting is on is a standing word.

## Context

An orchestrator's average wake was about 490 words, and 321 of them were the same every time: the rules, the settings and the instruction to keep its terminal quiet. The next steps of a staged task and of a builder's calls, 238 and 153 words, printed whole for each task. A session keeps what it was told until its context is compacted, so the repeats bought nothing in between.

## Decision

- **The standing words print whole on a session's first wake and on the first after its context was compacted.** Between those a wake prints only the ones that changed, `no longer: <line>` for a rule or setting that is gone, and one `standing: …` line that names `board.mjs standing`, which prints them all.
- **What a session was told is kept where the waits already were,** `data/.waits-shown-<session>.json`, now `{at, waits, steps, standing}` (`bin/standing-words.mjs`). A file that is missing, broken or in the old form means nothing was told, so everything prints.
- **The SessionStart hook tells of a compaction.** Claude Code runs it with `source: "compact"` after each one. It writes `data/.compacted-<session>`, and what was told before that file's time counts as lost. The watcher and the hook each write a file of their own, so neither can undo the other's.
- **The hook also says so in the new context,** in one line that names `board.mjs standing`: a wake can have printed its short form just before the compaction, and the session reads it just after.
- **It is done in `codex-share-auto.mjs`,** a SessionStart hook every session already has. A hook file added now would be missing from the sessions running as this lands, whose watchers would shorten words nothing brings back.
- **A long next step has a lead.** The staged task's wait and the calls wait carry `lead`, the words that stand for the step. The step prints whole the first time its kind comes up, then as its lead and the `board.mjs waits <task>` command. When its words change it prints whole again.
- **An event over the wait it opened says only what came in.** `EVENT_KINDS` rows have `came` for that, used only when that wait prints under it, since the board often records the wait half a second after the wake. The waits' own record prints as its plain line alone, with each task's title, and a reminder names no next steps.
- **A wake that tells standing words is read whole.** The orchestrator was seen dropping the `rule`, `setting` and `quiet` lines with `rg -v` and cutting lines short, which cost nothing while they came again on the next wake. The filter hook now denies any filter on such a wake's output.
- **A rules or settings file that can't be read says so and drops nothing,** so a failed read never reads as a removed rule.
- **An orchestrator hears the Codex line at each start of its context and when it changes,** by `data/.codex-told-<session>`. Any other session still hears it on every prompt: it has no board folder to keep what it was told.

## Measured

The 734 wakes this hub's board printed to its last two orchestrator sessions, 12/23 and 12/24, from the watcher's own output, replayed in order through the new wording with each session's compactions where its log has them.

| | before | after |
| --- | --- | --- |
| words in an average wake | 489 | 142 |
| tokens, at four characters each | 812 | 258 |
| words in a wake with the standing words already told (701 of them) | 488 | 126 |

The two sessions compacted 31 times, and the SessionStart hook ran with `compact` after every one.

The replay shortens the standing words, the two long steps and the waits' records. It leaves the other events as they were, so it counts nothing for those.

## Rejected

- Deleting the told file at a compaction: a session with no such file wakes at once, so each compaction would cost a wake of its own.
- Printing the standing words from the hook itself: the next wake brings them, and a second place that prints them could drift from the first.

## Known limits

- Nothing measures whether a rule said once is followed as well as one said on every wake.
- `$O` in a command names no file the filter hook can read, so a filter on it is judged as before.
