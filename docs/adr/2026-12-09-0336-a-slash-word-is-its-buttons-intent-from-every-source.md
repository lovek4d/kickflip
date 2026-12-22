# A slash word is its button's intent, from every source

Superseded by [a /name runs a Claude Code skill beside the work](2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md): the words are gone, research has a button, and a request comes only from a button or `--request`. The one request table stays.

Slash words had two parses with two behaviours. The page read /grill, /prototype, /visual and /review anywhere in a box's words and sent what the matching button sends. The server read /research alone, only as an ask's first word, from the stored text (`domain.mjs` `slashAsk`), as a true command: /research did nothing in a card's thread, nothing later in an ask's words, and the page's four words did nothing from Slack or a CLI ask. The owner (12/09): a slash command should be the same as clicking the button, an intent and not a command, through one seam. Research stays words-only, with no button; slash words count from every source.

## Decision

- **One request table and one parse, in one file both sides load.** `board/public/ui-requests.js` holds REQUESTS (flag, event, brief, words), `requestBy` and `slashOf`. The page loads it before `ui.js`; `board/requests.mjs` runs it in `node:vm`, as `domain.mjs` runs `ui-enums.js`. It replaces ui.js's table ([the page reads its requests from one table](2026-12-02-2200-the-page-reads-its-requests-from-one-table.md)).
- **Research is a row with no button.** Flag `research`, event `research-request`, brief `research`, words "Research requested". The request row still draws Grill, Prototype, Visual and Review. `domain.mjs` derives its request events, `REQUEST_COMMANDS`, the taps' briefs and `ASK_REQUESTS` from the table, so `--request research` is taken too.
- **The parse:** /grill, /prototype, /visual, /review or /research anywhere in the words, the last one winning, stripped from the text; /artifact still reads visual.
- **On a card**, /research typed in the thread sends `research-request`, which owes the orchestrator's research brief and moves a discussing or ready Todo card to researching, as /grill does for a grill (`questions.mjs` `planAgain`).
- **An ask carries its request from every source.** The page sends it as before. Every other ask reaches a board through `hub/boards.mjs` `appendEvent` (Slack intake and the hub's New task through the router, `kickflip handoff`, the hub's MCP file, `item add --ask`, schedules), which runs `requests.mjs` `askIntent` on it first: a slash word becomes `request` and leaves the text, a request already named wins, and the rest of the ask (its `quick` included) stays as it came, so an ask moved between boards keeps its intent whole.
- **The board files by `request` alone.** `slashAsk` is gone; `asks.mjs` `newAskCard` and `fileAsk` read `ask.data.request`, and the watcher's "a research ask" line (`bin/event-lines.mjs`) reads it too. A research ask still files straight into researching with its words as its research brief, so the board launches the planner with no triage ([research is a Todo phase its planner reports in](2026-12-05-0236-research-is-a-todo-phase-its-planner-reports-in.md)).

## Consequences

- An ask a board took before this change and stored with "/research" leading its words and no request is not read as research again. Asks are filed as they arrive, so none should be left.
- An ask's edit (`ask-edited`) is not parsed: its words retitle the card and nothing else.
- Onboarding's starter asks are written straight to the event log and carry no slash words.
