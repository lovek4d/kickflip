# A half-typed rule is kept as a draft

Status: accepted (lovek4d/kickflip#2211). Carries [every form keeps what you typed](2026-12-26-1900-every-form-keeps-what-you-typed.md) to the rules editor. Amends:

- [Edits save when focus leaves them](2026-11-16-2000-edits-save-when-focus-leaves-them.md): an emptied rule stays open, and a window switch or a closing dialog is not focus leaving a rule.
- [Board Settings keeps unsaved edits as drafts, with Discard beside Save](2026-12-29-1300-board-settings-keeps-unsaved-edits-with-discard-beside-save.md): a half-typed rule no longer asks before Settings closes.

The rules editor has no Save button, so it was left out when Settings' other edits became drafts. A rule half typed was in the box alone: closing Settings asked, and then lost it. The owner's rule is that every choice is saved and synced as it is made, confirmed or not, and on emptied boxes: "all text boxes should be aligned accordingly".

## Decision

- **The add box and each rule's edit are drafts**, one each: `form:rule-add` and `form:rule:<id>`, on the board's store for a board's rules and on the hub's for the hub's. A rule whose draft differs from its saved text shows open, with no focus, as leaving a focused box saves it.
- **Only the server taking the change empties it**, or the box itself. Adding and saving name the draft they confirm, so a page reloaded meanwhile still empties it. A refused one stays.
- **Focus has to leave.** A browser says `focusout` also as the window or tab is left, with the box still the focused one, and as a dialog closes under it, as Escape does. Neither saves. A tap elsewhere does, × and Done included.
- **An emptied edit stays open and empty**, saying a rule needs words, with its ✕ beside that: the box it replaces held the only other way to remove it on a phone. The saved rule applies until new words are typed. It is a draft as any other. Escape leaves the edit and drops it.
- **A removed rule takes its draft**: a board's in the server's pass over its drafts, the hub's as its rules are written.
- **Neither place asks before closing** for a rule. External tickets still does.

## Considered

- **One draft for the whole editor.** Its boxes would share one draft's 20,000 characters, and a rule's id isn't always a field name.
- **Saving the half-typed rule as Settings closes.** Every board's session would be sent half a sentence.
