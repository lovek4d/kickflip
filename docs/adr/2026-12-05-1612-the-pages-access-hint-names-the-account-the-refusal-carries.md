# The page's access hint names the account the refusal carries

[The refusal pages name the tailnet in its adapter's words](2026-12-05-1450-the-refusal-pages-name-the-tailnet-in-its-adapters-words.md) left the board page's own access landing ([a board out of reach keeps its copy or shows a landing](2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md)) saying "Only its owner's Tailscale account opens it." whatever adapter was loaded.

- **The refusal carries the words.** An `access` refusal sends the adapter's `refusalWords.account` in `x-kickflip-account`, beside `x-kickflip-down`, and `board/public/ui.js` `downOf` builds the hint from it. With Tailscale it reads as before.
- **An answer with no header** (the shell, which `downOf` also reads as lost access) reads "Only its owner's tailnet account opens it."
- **Only the account is sent**, not the sentence: a header can't carry its ’.

Considered:

- Putting the words in the board's data or the page shell. The page can paint from a saved copy, so they could be from another adapter, while the refusal is the answer that needs them.
