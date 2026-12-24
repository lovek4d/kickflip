# An unpicked prototype is gated when a task is readied

Status: superseded in part by [a prototype of several takes asks which way you lean](2026-12-24-0815-a-prototype-of-several-takes-asks-which-way-you-lean.md): no answer holds a task, so the gate is left only for a prototype the owner asked for that isn't drawn yet, and the `passed-over` wait for a missing pick is gone.

A ready task whose prototype round had ended with no take picked was never pulled, and nothing said why
(lovek4d/kickflip#1614). "No take picked" was decided once (`domain.mjs` noTakePicked) and enforced in places that
disagreed: the pull's `buildable` dropped the card silently, the Build tap and a build's start refused with words, and a
Send's staging checked it again. Nothing checked it where a card becomes ready, so the orchestrator could ready it, and
an Implement tap skipped only the questions still unresolved: a round the owner answered with a note and no take was
resolved by that note, so it stayed unpicked through the tap.

- **Implement skips every round.** An Implement tap (`questions.mjs` endPlanners, and so `item implement`) still
  resolves open and requested questions "Skipped: you tapped Implement", and also ends a round a note left unpicked: the
  task's questions are marked `moot_at`, keeping the notes they were resolved with. Implement means build what's there.
- **Readying is the gate.** `item set --phase ready` on a task with no take picked is refused, naming the question and the
  owner's note (`cards.mjs`). A build's start meets the same check, as `builder start` can build a task never readied.
  The Build tap's own refusal and the pull's `!unpicked` go: a tap and a pull start through that check, and an unpicked
  task reads prototyping (`domain.mjs` phaseOf), which no pull takes.
- **A task already stored ready and unpicked waits out loud.** One readied before this, or one a later answer left
  unpicked, is a `passed-over` wait after 10 minutes, naming the missing pick and the way out
  (`board/passed-over.mjs`).

This narrows [a prototype pick is the build's go](2026-11-03-0504-a-prototype-pick-is-the-builds-go.md): the owner's
Implement is also a go.

Considered:
- keeping `!unpicked` in the pull beside the ready gate: a second check that can only fire on what the gate refused;
- refusing Implement on an unpicked task: the tap is the owner saying to build what is there.
