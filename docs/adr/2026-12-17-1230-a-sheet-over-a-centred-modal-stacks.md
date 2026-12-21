# A sheet over a centred modal stacks

Follows [Every modal is the one shared sheet](2026-12-16-1227-every-modal-is-the-one-shared-sheet.md). Modals from modals stack always, so a sheet opened over a centred modal (Rename or Close board over a sidebar sheet, the Linear key over settings) is one more layer in the stack.

- **Strips.** `restack` leaves a centred modal out of the peek strips only while it is the top layer and every sheet beneath it is the pane's ([Board settings and Repo review open centred](2026-11-25-0100-board-settings-and-repo-review-open-centred.md)). With a sheet over it, or another centred modal beneath it, it joins the strips: the sheet over it is `data-over`, its backdrop dimming the modal ([each layer of a stack dims what is beneath it](2026-12-21-0616-each-layer-of-a-stack-dims-what-is-beneath-it.md)), and the modal is a peek strip.
- **One header.** The settings modals (board settings, hub settings, the Linear key, the sign-in PIN) draw `BoardUI.sheetHead` like every other sheet. It takes `sub`, a muted line under the title, and `label`, the ✕'s accessible name; `.settings-head` is gone.
