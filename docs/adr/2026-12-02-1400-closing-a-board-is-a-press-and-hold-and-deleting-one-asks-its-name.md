# Closing a board is a press and hold, and deleting one asks its name

Board Settings' Close board confirmed by the board's title typed into its sheet, and a closed board's Delete, which can't be undone, asked only the browser's plain confirm. The owner (#1341) asked to "use press and hold to delete for deleting board, and drop the type name to close, keep it for true delete from hub settings", and picked take A of `prototype-close-hold.html`: hold the red Close board button inside the sheet, with "no hint lines on holds, the user will learn from toasts and experience". Hub settings turned out to have no typed name to keep, so Delete gained one.

- **Close is held.** The Close board sheet keeps its text and its active-work warning and loses its typed field. Its red Close board button is `hold.js`'s hold ([one press-and-hold module](2026-12-02-0436-one-press-and-hold-module.md)): 900 ms, its fill growing meanwhile; letting go sooner closes nothing and toasts "Hold to close", inside the sheet. Nothing on the sheet explains the hold. With no active work the sheet is the same, the warning absent.
- **Assistive tech.** A click no pointer or key made asks the browser's own confirm, naming the board and saying the sheet's warning.
- **Focus.** The sheet opens on its title, not the red button, so a key still held from the Close board row can't run on into the close. A sheet shut while the button is held closes nothing.
- **The name still goes up.** The page posts the title the sheet shows, and the hub refuses a close whose name isn't the board's title, so a board renamed while the sheet is open is refused. `kickflip close <route> --name '<title>'` is unchanged.
- **Delete asks the name.** A closed board's Delete opens a sheet over its detail sheet with what goes and what stays, and a field for the board's title; its red Delete, a plain press, stays off until the title is typed exactly. The check is the page's: `POST /_hub/delete-board {route}` is unchanged. Retry still repeats a confirmed delete without asking again.

This supersedes the typed-name confirmation of [a closed board keeps its folder and can be reopened](2026-10-31-1603-a-closed-board-keeps-its-folder-and-can-be-reopened.md) and the plain confirm on Delete of [a closed board can be deleted](2026-11-18-2300-a-closed-board-can-be-deleted.md).

Considered:
- Holding the Close board row itself, with no sheet: no way to cancel, and the easiest accidental hold.
- A wide "Hold to close" bar beside Cancel that names the cost: it repeats the warning's count in the button.
