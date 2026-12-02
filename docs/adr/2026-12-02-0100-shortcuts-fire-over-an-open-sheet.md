# The double-key shortcuts fire over an open sheet, the left pane first

s s, h h, n n and f f (or /) register while a sheet has focus, as on the bare page; only a text field keeps them out.

On register, focus moves to the board's lanes (the left pane, `BoardUI.focusLeftPane`), then the shortcut acts. Open sheets stay open: search and the board switch act on the left pane, and New task and the shortcuts sheet are sheets of their own that stack over the open ones. Esc still closes only the top sheet, and f f's Escape handling still leaves the search alone while a sheet is open.

Owner's call: "Not while typing" for text boxes; "Keep them, stack the new one" for open sheets.

The two centred modals, New task and the shortcuts help, keep the page inert, so f f over either closes it as Esc does (a New task draft is kept) and opens the left pane's search once it has closed. Owner's pick: "Close the modal, then search".
