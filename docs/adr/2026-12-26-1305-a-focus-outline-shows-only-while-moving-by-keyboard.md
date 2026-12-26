# A focus outline shows only while the owner moves by keyboard

The board moves the focus by code as a sheet opens and closes, so Escape and a screen reader land in the right place. The styles ask for `:focus-visible`, but when code moved the focus the browser guesses whether to show it, and after a tap it sometimes shows: a blue box around a sheet's header, or around a card's header after its Start is backed out of (seen on iOS 26 Safari).

## Decision

The board keeps track itself (`board/public/keyboard-focus.js`). The owner is moving by keyboard from a Tab, an arrow key outside a text box, or a board shortcut that moves the focus, until the next press of a pointer. While they aren't, `<html data-pointer>` says so, and one rule at the top of `base.css` hides the focus outline, also where a parent draws it for a child.

- A text box keeps its border and outline as it is typed in.
- A header that takes the focus for Escape and the screen reader, or a dialog with none, shows no outline, by keyboard or not.
- The attribute marks the quiet state, so a page without the script keeps the browser's outlines.
- A rule that has a parent draw a child's focus is added to the list in that one rule.
