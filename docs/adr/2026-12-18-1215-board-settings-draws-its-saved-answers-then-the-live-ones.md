# Board Settings draws its saved answers, then the live ones

Board Settings showed Loading… in each part on every open, though this device held every part's last answer: copies showed only while the board was out of reach. The owner chose "Draw the saved answers first, then the live ones".

Supersedes in part [A board out of reach keeps its copy, undimmed, or shows a landing](2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md): only its sentence that copies are shown solely while the board is out of reach, and for Settings only. Out of reach, Settings still shows the copy line, goes read only and reopens live.

Amended by [Board Settings keeps unsaved edits as drafts, with Discard beside Save](2026-12-29-1300-board-settings-keeps-unsaved-edits-with-discard-beside-save.md): that is only for a Settings opened out of reach, and once the board has answered a failed read is tried again with the page left as it is.

Superseded in part by [What you start or change with no signal is sent once you're back](2026-12-31-1140-what-you-start-or-change-with-no-signal-is-sent-once-youre-back.md): a saved answer takes changes, in reach or not, and only the few controls that need the live answer are held, each saying why. Out of reach, the live answers land in place, and only a copy of another shape is read only and reopened by the shell.

## Decision

`settings-answers.js` `load` draws a part's saved answer at once and its live answer when it comes. Loading… shows only with no copy. A live answer equal to the saved one draws nothing; one that differs leaves the scroll and the focus where they are.

- **Nothing is changed or sent off a saved answer.** Each load names the controls it fills, and they are held until its live answer lands, by the hub page's `HubKit.holdUntilLive` ([The hub page paints its last answer at once, and sends wait for the live one](2026-11-17-1700-the-hub-page-paints-its-last-answer-at-once.md)), told which control was tapped. The hold is per part, so one slow answer, such as Linear's, holds only its own. Held controls look the same: a tap gets the hub page's toast, a text box takes no typing, and a select's pick goes back. Scrolling, Done, links and Close board work.
- **Close board's sheet opens only on a live answer**, which its tap asks for, so the active work it lists is current.
- **One editor each.** The ticket picker and the rules editor are mounted on the first draw and handed the live answer after it, never mounted again.
- **A save refreshes the copy**, so the next open doesn't flash the old value.
- **A copy is `{shape, data}`**, as the hub page saves its own, because both read `/_hub/api/settings`: with two layouts under one key, each overwrote a copy the other could use. A copy of another shape ([a saved copy is keyed on its shape's number](2026-12-21-0856-a-saved-copy-is-keyed-on-its-shapes-number.md)) is ignored while the board is reachable. A copy saved in another layout reads as none, until the next open with the board in reach replaces it.
- **Out of reach, the shell reopens it.** Once the board answers, `shell.js` takes the Settings sheet down and mounts it again over the sheets it was over, with the URL and the board under it left as they are.

## Considered

Holding the whole sheet until every answer is in, as the hub page does with its one answer: Settings reads many, and the slowest would hold them all.
