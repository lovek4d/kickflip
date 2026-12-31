# The page reads its requests from one table, and a request's line has the board's words from the tap

The four requests, Prototype, Grill, Visual and Review, were written out separately on the page: the thread's word-to-event and event-to-words maps, the questions sheet's own pair, the snapshot's event-to-button map and the New task box's Review-is-reviewer rule. A question's request went in the answer outbox with only its note and pick, so its thread line drew the note alone (or the bare "Prototype requested") until the board's line, "Question N · <question>" with the pick and note, took its place.

- ui.js REQUESTS is the one table: each request's flag (the button's and slash word's name), event (domain.mjs REQUEST_COMMANDS), brief kind (BRIEF_KINDS) and words (COMMANDS). The thread's reply box, the questions sheet, the New task box, the outbox's lines and the snapshot's sending buttons all read it. request-intents.test.mjs holds it to domain.mjs.
- BoardUI.requestWords builds a question request's words the way domain.mjs actionText does: "Question N · <question>", then "→ <id>. <label>" for a pick and "→ <note>" for a note. The questions sheet puts them in the outbox entry as its text when the owner taps, and the thread draws that text, so the line reads the same from sending… through waiting… to the board's own line.
- A thread's request keeps its words as before: its text, or the bare request line.
- A New task sent with a request shows that request's words in its New strip row while it sends, as the card it becomes shows them on its ask.
- The events sent to the board are unchanged. The board's half, an ask keeping its request on every path, is #1343.

The table moved to `ui-requests.js`, which the board's intake loads too, and research joined it with no button: [a slash word is its button's intent from every source](2026-12-09-0336-a-slash-word-is-its-buttons-intent-from-every-source.md).

Every other kind of tap is described beside it: [Taps are a module of their own, and each kind is described once](2026-12-31-1610-taps-are-a-module-of-their-own-and-each-kind-is-described-once.md).
