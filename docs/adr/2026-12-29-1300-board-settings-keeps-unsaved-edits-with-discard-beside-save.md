# Board Settings keeps unsaved edits as drafts, with Discard beside Save

Amended by [A retrying control turns pale red, and its Save can be taken back](2026-12-31-1612-a-retrying-control-turns-pale-red.md): Discard waits only for a save's first try.

Status: accepted (lovek4d/kickflip#2155). Carries [every choice is kept before it's confirmed](2026-12-26-0712-every-choice-is-kept-before-its-confirmed.md) and [every form keeps what you typed](2026-12-26-1900-every-form-keeps-what-you-typed.md) to Board Settings. Amends:

- [Board Settings opens the scripts on a page of their own](2026-12-24-1210-board-settings-opens-the-scripts-on-a-page-of-their-own.md): leaving no longer asks, and a copy's Cancel is Discard.
- [A board out of reach keeps its copy, undimmed, or shows a landing](2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md) and [Board Settings draws its saved answers, then the live ones](2026-12-18-1215-board-settings-draws-its-saved-answers-then-the-live-ones.md): Settings turns read only, and opens again by itself, only when it was opened out of reach.

After a save, Board Settings reads some answers again. When the board was restarting just then, the whole of Settings turned read only and then opened from scratch, dropping every other unsaved edit without asking. Leaving the Scripts page asked, and then dropped them too. The owner: "saving the text to the text field, not to the configuration. The save button should get a discard as well, when holding changes written prior".

## Decision

- **A failed read leaves the page as it is.** Once the board has answered, a read that fails is tried again until it lands, with nothing said. A part whose first answer is still out keeps its copy, held. The hub's own answers don't count, since the hub answers while the board is down.
- **Nothing opens Settings again under an edit.** When a change left by an earlier page, or by a Settings since closed, ends, each part takes its live answer and keeps what is typed in it.
- **An edit that waits for Save is a draft**: each script, each schedule, and the reviewers' ticks. Each is a form of its own on the board it was typed on (`form:script:<name>`, `form:schedule:<id>`, `form:reviewers`), so a long script never uses up another's room. A script is shared by the boards on its repo; its draft is not. A schedule with a draft shows open.
- **A draft runs nowhere.** Builds and landings read the saved script alone.
- **Save and Discard show together** while there is something unsaved, whenever and wherever it was typed. With nothing unsaved, Discard is gone and Save is disabled. Save never moves: Discard is at its right, and at its left in Reviewers, whose Save is at the right edge. Discard is grey with no border, so it can't be read as Delete, which removes kickflip's whole copy.
- **Discard acts at once and turns into Undo** for 3 seconds in the same place, red with a ring, by the rule of [a removed chip](2026-12-26-0345-a-removed-chip-turns-red-with-an-undo.md): a resting mouse or keyboard focus stops the time, and a double tap discards. Typing ends it. The draft stays on the server until then, and goes at once as the page or Settings is left.
- **While a save is on its way** it pulses and Discard is disabled. A refusal says why under the row. Words typed since the tap stay a draft: the sent change empties each field as of the time it was sent, so the newest change still wins.
- **The line under a box** says Not saved, when the draft was typed if not since Settings opened, and what runs until Save. The Scripts row counts those not saved.
- **A saved script that changed under a draft** says when, in orange, with the saved text folded under it. The draft keeps a hash of the text it began from, as the text itself would use up the draft's 20,000 characters.
- **A script too long to keep says so** under its box: it stays in the window only.

Rules and External tickets have no Save, so no Discard. A rule half typed is a draft too ([A half-typed rule is kept as a draft](2026-12-30-2215-a-half-typed-rule-is-kept-as-a-draft.md)).

## Considered

- **Saving a script as it is typed.** A half-written script would run in the next build.
- **A confirm dialog on Discard.** It guards one stray tap with a dialog every time, and leaves no way back after it.
- **One draft for the Scripts page.** Its scripts would share one 20,000 character limit.
