# Every modal is the one shared sheet

Owner (11/28): "Audit to make sure all modals are shared, I see the host load modal feels different from new task".
Answering where a sheet from the sidebar sits over an open stack: "The centering is not the issue, it should just be
using a shared component". Then: "Keep it dry".

Host load, a failed start, the shortcuts, New board, Change branch, a choice (Pull in issues) and the Linear key each
opened with their own `showModal()` and closed with a bare `close()`. They skipped the stack: no closing slide, no peek
strip or single backdrop when opened from settings, a ✕ without the ghost look and titles of 16 or 17px where every
other sheet has 15px.

## Decision

- **One sheet, `board/public/ui-sheet.js`.** The sheet stack moved out of `ui.js` whole (`openSheet`, `closeSheet`,
  `pushPage`, the one Escape, backdrop and strip taps, focus, swipe to dismiss). Every modal opens through `openSheet`
  and closes through `closeSheet` or its own `close()`.
- **One header, `BoardUI.sheetHead`.** Its title and the ghost ✕, labelled "Close", for every `.sheet`: New task, the
  board's small sheets, the hub's Reminders and closed board, and the sheets above. No sheet sets a title size of its
  own.
- **One way to make a sheet for one showing, `BoardUI.makeSheet`.** It builds the dialog, opens it through `openSheet`,
  registers the swipe, and once the sheet has closed for good removes it and gives the focus back. A close that the
  stack shows again in its place is no leaving.
- **Stacking as any sheet.** Change branch, a choice and the Linear key open from a tap in settings, so they stack on
  it. The sidebar's sheets (Host load, a failed start, the shortcuts, New board) open with `openSheet`'s `centred`
  option, the only variant: from 900px they sit centred over the stack as it is, and on a phone they are sheets like any
  other.
- **Outside it, by design:** the lightbox, a full-window image, and `BoardDialogs.confirm`/`notice`, the page's own
  `window.confirm` and `window.alert`, above any sheet. `board/modal-shared.test.mjs` fails any other `showModal()`.
- Settings modals (`.settings-modal`, the Linear key among them) draw `sheetHead` too, with its `sub` line and its own
  close `label` ([A sheet over a centred modal stacks](2026-12-17-1230-a-sheet-over-a-centred-modal-stacks.md)).

Amends [One standard sheet size](2026-11-18-0415-one-standard-sheet-size.md): the size classes stay; every modal of
every size goes through `openSheet`.
