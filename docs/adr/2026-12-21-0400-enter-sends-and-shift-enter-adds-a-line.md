# Enter sends and Shift+Enter adds a line

The owner (lovek4d/kickflip#1775): "wondering about moving cmd enter buttons to just enter, and relying on shift enter to make new lines. more aligned with actual claude code interface. hints just drop the cmd icon and keep enter."

**Enter presses a composer's first send button, Shift+Enter adds a line.** ⌥↵ (Alt+↵ off a Mac) still presses the second, and ⌘↵ and Ctrl+↵ still press the first, so the old habit sends rather than leaving a stray line. `BoardUI.sendNth` holds the rule, for `keyedSend` and the prototype viewer's note.

**Only with a keyboard.** A plain Enter sends where `(hover: hover) and (pointer: fine)` matches, the test the key hints use. On a phone, or an iPad without a keyboard, Return adds a line and the send button sends, as in the Claude app.

**An Enter that ends an IME composition never sends** (`isComposing`, or Safari's keyCode 229), and nor does a held Enter repeating.

The hints read ↵ and ⌥↵, and the shortcuts sheet lists ↵ Send and ⇧↵ New line.

Supersedes the keys in [each text box sends its intent from a key, and attaches inside the box](2026-11-04-2343-each-text-box-sends-its-intent-from-a-key.md).
