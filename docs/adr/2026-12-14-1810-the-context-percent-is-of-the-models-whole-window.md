# The context percent is of the model's whole window

lovek4d/kickflip#1655. The owner: "seems the context % on the sidebar and statusline is against the autocompact limit? should that be out of actual model context instead to be more honest?"

kickflip showed Claude Code's `context_window.used_percentage` unchanged. Since about Claude Code 2.1.336 that number is measured against the session's auto-compact window, not the model's whole window. A live Opus 5.5 input read 15 for 45612 tokens: 15% of its 300K auto-compact window, 4% of its 1M model window. The input carries the model's window (`context_window_size`) and the tokens (`total_input_tokens`), but not the auto-compact window.

## Decision

- **The shown percent is `total_input_tokens` ÷ `context_window_size`,** floored, on the status line and the sidebar chip, as "N% ctx". With no token counts, as before the first response and right after `/compact`, neither shows one.
- **The compact percent stays in the chip's tooltip,** "5% ctx, 15% to compact". The owner asked for it there only.
- **The chip's colour follows the whole window:** the warn colour over 80% and red over 90%, the owner's picks. It replaces a single red mark at 90.
- **Context full stays on the compact percent.** It is a stall check, not a colour: a session that has filled its auto-compact window stops answering long before 95% of a 1M window, so on the whole-window number it could never fire.

The saved reading is `{window, percent, at}`, with `percent` still Claude Code's own.

## Consequences

A session whose auto-compact window is well under its model's window never reaches the chip's colours, since it compacts first.
