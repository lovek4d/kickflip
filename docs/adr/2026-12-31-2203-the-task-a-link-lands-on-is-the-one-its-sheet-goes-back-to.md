# The task a link lands on is the one its sheet goes back to

lovek4d/kickflip#2303. Amends [the card a sheet was opened from stays in place behind it](2026-12-26-0300-the-card-a-sheet-was-opened-from-stays-in-place-behind-it.md).

## Context

The owner: "Closing a full screen question sheet on mobile should scroll the related task’s header into view if the task is not visible, or see if the existing pinning scroll logic for full sheets is broken".

Only a tap in a task made it the source of the sheet it opened. A sheet opened by a link, such as the row's Action needed or open questions, or a notification, had none: the link lands its task first, and a landing forgets the tap. The landing's own hold ends at the first touch in the sheet, so closing it could leave the task out of view.

## Decision

The task a link lands on counts as tapped (`app-core.js` `land`). The sheet opened next has it as its source, and with a sheet already open it is the source at once, in place of the one before. The close then treats it as any source.

## Considered

- A step at the close that scrolls to the task's header when it is out of view: a second rule for where a close leaves the page, and every case that lost the task was one with no source.
