# The skill keeps its handoffs, and the reference moves to a doc

Follows [what only the skill carried moves into its moment's words](2026-12-04-2330-what-only-the-skill-carried-moves-into-its-moments-words.md). Amends [every signal that wakes the orchestrator says what to do](2026-11-07-0043-every-signal-that-wakes-the-orchestrator-says-what-to-do.md) and [a moment's rule lives in its wait's Next text](2026-11-16-0700-a-moments-rule-lives-in-its-waits-next-text.md).

The owner (12/02): "we should be moving away from skill guidance except for handoff points where the orchestrator steps in or is asked for something, and those should be made concise". An audit of SKILL.md (about 36,000 words, every session loading all of it) found 46% already said or done by code, 20% reference, 8% the session's own handoffs and 8% that nothing carried. The owner chose "Fixes first, then cuts in steps": the false lines were fixed, a wait's Next can be read again, and each uncarried rule got its home before this cut.

## Decision

- **SKILL.md keeps only the handoffs**: the entry points, the join steps and one list of the moments the orchestrator judges, about a thousand words. What to do at a moment is said where it happens: a wait's Next, an event line, a refusal, a command's `--help`, an agent's brief.
- **The reference moves to `docs/reference.md`**: install, update, fork, release, tailnet, prereqs, pages, the prefix rule, the starter kit, the sidebar and hub page, try builds and scripts, tickets, asking other boards, reviewers and Slack, rules, schedules, merges, board sessions, the pause line, push notifications, changes, closing, moving and leaving. It ships in the package, SKILL.md points at it, and README.md links it. Whole paragraphs moved as written, with their ADR links; a session reads the part it needs.
- **Cut outright**: the Watch step's detail, the role paragraph and the board template paragraph (lanes, phases, buttons, briefs, judgment calls, landing), and the rules sections that waits, lines, help and briefs now carry, ADR links with them.
- **A few uncarried rules stay in SKILL.md as one line each**, where nothing says them at their moment: an ask that asks for a grill, prototype or visual is triaged into that phase; link a task as you sort it; two tasks that only share a file wait on nothing; a missing reviewer is added when a PR goes ready; the owner's words that set standing work (codify, a cadence, a reminder); one reply to a rules change.
- **Tests.** `bin/event-lines.test.mjs` no longer needs a SKILL.md entry for every kind that wakes the session, nor the Watch step to name every wait kind: each kind's line is what the session reads, and the line test already proves every waking kind has one. It still fails when SKILL.md or the reference describes an event nothing writes. `bin/skill-links.test.mjs` checks the ADR links of both files, that SKILL.md points at the reference and the package ships it, and that the reference says how a Slack DM's @kickflip is filed.

## Considered

- Moving the reference into README.md: it is the npm page, written for someone deciding to install, and would grow by fifteen thousand words.
- Moving only the words the audit classed reference and cutting the mechanics mixed into those paragraphs: the paragraphs read as the hub's documentation for the owner and contributors, so they moved whole; none of it is loaded into a session.

A word cap on SKILL.md, so it cannot grow back, is its own task.
