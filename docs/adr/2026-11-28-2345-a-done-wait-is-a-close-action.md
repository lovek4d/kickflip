# A Done wait is a close action

The owner split #1257's audit into parts and picked this one: fold the Done wait into the card's action. A card the
board finds waiting on the owner's Done from its state (its owner step after the code landed, a published release, a
reopened or answered card Claude has answered) used to carry `awaitsDone`, `ownerStep` and `ownerCheck` and no action.
It now carries the action `close`, the same kind the orchestrator's `--close` mark gives.

- **The action.** `board/domain.mjs` `closeOf` gives `{kind: 'close', url, label, step?, check?}`: the label is the
  owner step's words, else "Tap Done"; `step` is set when there is an owner step, and `check` is the step's code check
  (`{words, broken}`). `awaitsDone`, `ownerStep` and `ownerCheck` are gone from the built card. The stored
  `owner_step` and `owner_check` are unchanged.
- **What it shows.** The Action needed badge, the board's Action needed filter, a Needs you line, and Done in orange
  (`resolvedByOf` maps `close` to Done). The card still waits in In Review with no bump, its label as its Next. The
  top-right check glyph, its title and Done's confirm read `action.step`, and the check line reads `action.check`.
  While a Done or Implement tap sends, the glyph stays drawn and disabled from the action the page cleared
  (`ui-snapshot.js` keeps it as `resolved`).
- **One push.** `ownerActions` no longer skips `close`, so the board's live row counts "N to close" and pushes for it.
- **No migration.** No action kind is renamed, so `bell-stages.json` and `action-pushes.json` keep their meaning. A belled
  card already waiting on Done was saved with no action, so the first check after this lands sends it one real "needs
  you" push; its Tap Done joins the live row too.
- **Questions still win.** A stalled card, a script offer and open questions are higher actions, as before. A card
  whose only questions are its builder's deferred asks keeps the close as its action.

Supersedes [a card waiting only to be closed has no Action needed](2026-11-03-0137-a-card-waiting-only-to-be-closed-has-no-action-needed.md)
and the Tap Done part of [Tap Done and orchestrator-wait reminders do not push](2026-11-15-1500-tap-done-and-orchestrator-wait-reminders-do-not-push.md).
