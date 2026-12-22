# Finished work waits for the owner only when nobody else can check it

The board held a few landed tasks In Review with a step such as "review this on your phone". The owner liked it for a few, not for many.

The owner's answer to "Which finished tasks should wait In Review for you to look at them?" was "Only what no one else can check".

- **The rule.** A finished task waits for the owner only for a real phone, the owner's own account, or a step only they can take. An agent checks everything else, with screenshots where it is something to look at, before the land. Everything else closes by itself.
- **Decided before the build.** The orchestrator decides as it judges a staged task (`board/staging-next.mjs`). A task that needs the owner's look goes ready with `--owner-step`, and its thread says "After it lands it waits for you: <step>" under the ready line, so the owner can object before anything is built. It is its own line because a status line holds one check or one step, not both. A step too long for that line refuses the ready, so it is never cut.
- **Builders follow it too.** A builder passes no `--owner-step` for what it or the orchestrator can check with a test, a command or a screenshot. What only the owner can check is a judgment call as well as the step.
- **A step comes off.** `item set --owner-step ""` removes the step and its check, with a thread line. A landed task that was waiting on it closes, as the owner's Done closes it: its ticket moves and the tasks behind it are freed. A Next left on it, or a release still publishing, keeps holding it.
- **No new state.** The step is the stored `owner_step` of [a card whose code landed stays in review while an owner step remains](2026-11-04-0158-a-card-whose-code-landed-stays-in-review-while-an-owner-step-remains.md).

A build with nothing to land still waits for the owner's Done ([a verified build with nothing to land waits for your Done](2026-12-05-1500-a-verified-build-with-nothing-to-land-waits-for-your-done.md)).
