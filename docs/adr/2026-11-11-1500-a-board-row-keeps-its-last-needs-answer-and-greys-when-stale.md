# A board row keeps its last needs answer and goes gray when stale

Superseded in part by [a board's row says only working, thinking or idle](2026-12-22-0520-a-boards-row-says-only-working-thinking-or-idle.md): the grey row says no "(stale)", and a board whose server is down keeps its last answer too.

A board's `GET /_claude/needs` read that fails or runs over 1.5 s used to be cached as `null`, so the sidebar row lost its status line and lane chips (only ctx stayed). The hub now keeps each board's last good answer (`holdNeeds` in hub/home.mjs) and shows it while a read fails. The held answer still counts toward the logo count and the app badge.

## One copy per board (lovek4d/kickflip#1959)

The hub holds one copy of each board's answer (hub/needs-copy.mjs), and the sidebar, `/_hub/needs.json` and the badge totals all read it. No reader decides for itself how old is too old. The copy is replaced:

- by the 15-second look, which asks every board;
- at once when a board signals a change, or a read asks for it fresh;
- by a read that finds it older than one look, which happens with no page open, when there is no look and no change stream.

A look or a plain read shares an ask already under way. A fresh one asks anew, since the ask under way may have left before the change it was told of.

A row goes flat gray when two looks in a row got no answer, and a good answer from any ask clears it at once. A failed ask from a change signal or a read counts as no look. So a restart, which takes about a second, never shows, and a board that stops grays on the second look after it. Counting looks replaces an age limit on the last good answer: with a look every 15 seconds, that answer is already that old at every ask.

A dropped device stream does not stale rows: the header's yellow refresh covers that, and "stale" on an item otherwise means its own builder is stalled.

This bends AGENTS.md's colour priority on a stale row: gray hides a red chip there. CONTEXT.md's Colour rule says so.
