# Rules for lanes, phases and colours

These rules were written only in the glossary. Each was checked against the code and moved here as [a glossary entry says what the word means, and its rules are in decisions](2026-12-25-1600-a-glossary-entry-says-what-the-word-means.md) says, under the word it is about.

### Board search

- A switch to another board and back keeps the search: the words typed and the open bar (`board/public/app-search.js`). A reload ends it.

### Lane

- The time on a task's last line reads the time alone when it is today, with the day before today ("10/31, 2:49 PM"), and with the year too once it is more than 365 days ago (`board/public/ui.js` `cardTime`).

### Checking

- A builder that couldn't finish hands back the same way, with a judgment call that says why.

### Phase

- A Todo task in reading reads discussing, in grey, as the other planning phases do (`board/public/ui-cards.js` `PHASE_LOOK`, [a builder's line starts at its briefing](2026-12-26-0930-a-builders-line-starts-at-its-briefing.md)).

### Todo phase

- The pull takes a ready task only while nothing blocks it and nothing waits on the owner for it. An action such as an offered script to run or a recommended reply to send keeps it in Todo, and so does a refused start, until the refusal clears, or a stall, until the owner's message (`board/pull-queue.mjs` `pullableCard`).
