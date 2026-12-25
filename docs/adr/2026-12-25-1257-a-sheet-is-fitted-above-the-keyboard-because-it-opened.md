---
status: accepted
---

# A sheet is fitted above the keyboard because it opened

A sheet followed the phone's keyboard only when its own code called `fitSheet`. One that was missed had its text box
covered; Rename board's was lifted only by chance, through the `--kb` of the Settings modal it sits in.

`BoardUI.openSheet` (`board/public/ui-sheet.js`) fits every sheet and modal it opens, and the sheets in its stack are
fitted again as the view changes. No caller asks for it, and none needs it before its sheet opens.

- One set of listeners serves the stack, so a view that drops a sheet without closing it has nothing to release. A sheet
  stops following as it leaves the stack, which a close does as it starts.
- Each gets its own `--kb`, `--view-top` and `--view-height`, so one inside another's markup never takes its parent's.
- In `sheets.css`, a phone sheet lets its content past its own box only where something inside it scrolls, a form or the
  reader's body. Sheets with neither keep scrolling in their own box.

`board/sheet-fit.test.mjs` opens every sheet the views' markup draws, so a new one is covered without being listed.
