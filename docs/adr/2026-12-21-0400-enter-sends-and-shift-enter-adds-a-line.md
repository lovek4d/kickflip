# Enter sends and Shift+Enter adds a line

The owner (lovek4d/kickflip#1775): "wondering about moving cmd enter buttons to just enter, and relying on shift enter to make new lines. more aligned with actual claude code interface. hints just drop the cmd icon and keep enter."

**Enter presses a composer's first send button, Shift+Enter adds a line.** ⌥↵ (Alt+↵ off a Mac) still presses the second, and ⌘↵ and Ctrl+↵ still press the first, so the old habit sends rather than leaving a stray line. `BoardUI.sendNth` holds the rule, for `keyedSend` and the prototype viewer's note.

**Only with a keyboard.** A plain Enter sends where `(hover: hover) and (pointer: fine)` matches, the test the key hints use. On a phone, or an iPad without a keyboard, Return adds a line and the send button sends, as in the Claude app.

**An Enter that ends an IME composition never sends** (`isComposing`, or Safari's keyCode 229), and nor does a held Enter repeating.

The hints read ↵ and ⌥↵, and the shortcuts sheet lists ↵ Send and ⇧↵ New line.

Supersedes the keys in [each text box sends its intent from a key, and attaches inside the box](2026-11-04-2343-each-text-box-sends-its-intent-from-a-key.md).

## In the questions sheet, ↵ sends one question and ⌘↵ sends all

The owner (lovek4d/kickflip#2185): "enter on a text box in like questions for example to only submit the question that enter was clicked in rather than sending all of them", "I would want only that text field and the related question choice to be submitted", and "Cmd enter should capture whenever the sheet is focused too".

The questions sheet is one form, so there a box's ↵ pressed the one Send, which sent every answered question. Instead:

- **↵ sends the question it is pressed in**, from its note box or a choice: its note, files and pick, as a set of its own. The rest keep their drafts. While another question is still to send, the sheet stays, the focus on the next unanswered one's note box, else the next answered one's. A choice's Enter never submits the form as the browser would, and a clicked choice takes the focus, which Safari doesn't give it.
- **⌘↵ (Ctrl+↵ off a Mac) sends all that is answered** while the focus is anywhere in the sheet, as Send does, and Send's hint reads so. A part of the sheet that draws itself again keeps the focus in the sheet.
- **A phone is unchanged**: Return adds a line in a note, and Send sends all.
