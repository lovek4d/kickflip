# Rules for usage, pauses and records

These rules were written only in the glossary. Each was checked against the code and moved here as [a glossary entry says what the word means, and its rules are in decisions](2026-12-25-1600-a-glossary-entry-says-what-the-word-means.md) says, under the word it is about.

### View

- A board opened again in the same page, by a switch of boards, puts the owner back in the box they were typing in, with its caret or selection and its scroll, only with a mouse or trackpad (`(hover: hover) and (pointer: fine)`). A phone gets no focus back, since that would open its keyboard. A fresh link that names a task restores no box, and neither does a reload.

### Hub page

- From the top it holds the Claude login row, the pause or Keep going banner, the New strip while it has a row, the usage readings, Board defaults, Autonomous, Capacity and Priority, then Health, Integrations and the Hub settings summary rows.
- Health holds the Hub row, which reads the hub status, then the Machine row, then the Keep awake toggle.

### Poll

- A back-off that runs only while something is down, starting or busy has its own entry in `shared/polls.mjs`, and its `poll: <id>` comment, like any timer.

### Pause line

- "Pause work at" is the last control in the hub page's Usage section, below Codex's block.
