# A retrying control turns pale red, and its Save can be taken back

lovek4d/kickflip#2288. Amends:

- [A tap moves its task at once and pulses until it's saved](2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md): what red looks like on a control that isn't an icon or a chip.
- [Board Settings keeps unsaved edits as drafts, with Discard beside Save](2026-12-29-1300-board-settings-keeps-unsaved-edits-with-discard-beside-save.md): Discard waits only for a save's first try.
- [A failed send retries by itself, and an X takes it back](2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md): one answer without a reason is a refusal.

Ticking reviewers in Board settings had saved nothing since 0.35.0. The page sent the ticks to `api/reviewers`, which the
board had no route for. Its bare 405 read as a board out of reach, so Save retried for good, said nothing of why, and
held Discard disabled. The owner also asked to "revisit styling on blue buttons that get an ugly red border when
retrying": red words on the blue fill measured 1.02:1 in light and 1.18:1 in dark.

## The look

One rule serves every control (`board/public/threads.css` `.changing.retrying`), still pulsing as before:

| Control | Retrying |
|---|---|
| A button, filled or outlined, and a choice in a row | pale red fill, darker red words, soft red edge |
| A button with no box, such as the ↻ | red words or icon alone |
| A text box or select | pale red, its words in their own colour |
| A toggle | a red outline too, as an unticked one showed only the pulse |

- **Never a solid red fill**, which is a button that stops something, such as Exit.
- **"retrying…" stands in the line beside a Save**, in place of "Not saved": Board settings' reviewers, schedules and
  scripts, and the Rename sheet.

## Discard while a save retries

Discard waits out the first try, then works. A try may have reached the board with its answer lost, so the page lets the
one under way end and then reads what the board holds. It shows that, never the old values over a save that got through.

## No such address is a refusal

A 404 or 405 with no JSON ends the change with its reason when it comes from a server that takes changes, which
`x-kickflip-changed` on the answer tells. The hub's page in a stopped board's place has no such header and is still
retried.

`hub/settings-routes.test.mjs` sends every change the settings pages can make to a real hub and board, and fails on an
address in their code that it doesn't list.

## Considered

- **A red mark inside the button.** It can't be seen on blue.
- **Words beside the button alone.** The button stays blue, against red from the first failed try.
- **Cutting off the try under way on Discard.** The board may already be writing it, so a read just after could show the
  old values.
