# A box you emptied stays empty when you leave it

Status: accepted (lovek4d/kickflip#2266). Amends:

- [Board Settings edits the board's description](2026-11-16-2000-board-settings-edits-the-boards-description.md): an emptied description stays empty, and the saved text doesn't come back into the box.
- [Edits save when focus leaves them](2026-11-16-2000-edits-save-when-focus-leaves-them.md) and [A half-typed rule is kept as a draft](2026-12-30-2215-a-half-typed-rule-is-kept-as-a-draft.md): what counts as leaving a box is the same for every box, and a rule saves once the tap that left it has landed.
- [The owner's stop withdraws the requests its run held](2026-12-26-1910-the-owners-stop-withdraws-the-requests-its-run-held.md): a note or pick emptied since the request stays empty.

The owner emptied a box, tapped off it, and the text filled back in. Asked which box, they said "all text boxes should be aligned accordingly".

## Decision

- **A window or tab switch isn't leaving a box.** A browser says `focusout` then too, with the box still the focused one, so every box that saves on leaving asks `BoardDraftBox.left` first. Half-typed words aren't sent, and stay in the box.
- **A box that needs a value stays empty, and says so**: the board's description, the nightly time and the review digest's time. Beside it, what it needs and that the saved value is still in use. Nothing is posted, and a later answer or redraw leaves the box alone. Closed and opened again, it shows the saved value, which keeps [every form keeps what you typed](2026-12-26-1900-every-form-keeps-what-you-typed.md): an empty box is nothing to keep.
- **What a leaving saves or draws waits for the press to end** (`BoardDraftBox.afterPress`), so a button under the finger isn't replaced before its click. In the rules editor the save itself waits.
- **A note that arrives while the note box has focus is drawn as the box is left**, unless something was typed since, which is then the newer.
- **Sending a question's note or pick empties its draft as of when it was typed**, 1 ms after, and only while it still holds what was sent. The emptying then never reads as made after the request, so a dropped request can tell it from the owner emptying the box since, and puts back only what the owner didn't empty.

## Limits

- A request made before this change emptied its draft as of when the send was answered, so its note isn't put back if it is dropped. A page not yet reloaded does the same.
- A device whose clock runs far enough ahead reads as having emptied the draft after the request.

## Considered

- **Putting the saved value back with the reason**, as the description did. It is the refill the owner reported.
- **A closing dialog not counting as leaving**, for every box, as for rules. A box that keeps no draft would lose what was typed as Escape closed it.
- **A flag on the draft saying a send emptied it.** It is another stored field for what the time already says.
