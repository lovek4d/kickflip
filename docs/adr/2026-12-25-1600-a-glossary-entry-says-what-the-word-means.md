# A glossary entry says what the word means, and its rules are in decisions

CONTEXT.md had grown to 205 entries and about 37,000 words, because each change added its rule to the entry of the word it touched. A word's meaning was buried under history and rules, and a rule changed later stayed behind in the glossary: the glossary review found about fifteen untrue lines. The owner approved cutting each entry to its meaning.

## Decision

- **An entry is one to three sentences on what the word means**, on one line, the first a definition that needs no other entry.
- **`Rules:` links the decisions that hold its rules**, by title, and `_Avoid_:` lists the words not to use. Neither line holds a rule of its own.
- **A new rule goes in an ADR.** The change that makes it adds the ADR's link to the entry's Rules line, and touches the meaning only when the word means something else now.
- **Code, prompts and docs cite the decision for a rule**, and the glossary only for a word.
- **`shared/glossary.test.mjs` checks it**: the sentences, one entry per name, no link inside the meaning, and that every linked file exists.

The rules that only the glossary held were checked against the code and moved to these, grouped by entry:

- [Rules for the hub's folders, sidebar and sheets](2026-12-25-1601-rules-for-the-hubs-folders-sidebar-and-sheets.md)
- [Rules for usage, pauses and records](2026-12-25-1602-rules-for-usage-pauses-and-records.md)
- [Rules for an orchestrator's state and the hub's settings](2026-12-25-1603-rules-for-an-orchestrators-state-and-the-hubs-settings.md)
- [Rules for a task's badges, buttons and reviewers](2026-12-25-1604-rules-for-a-tasks-badges-buttons-and-reviewers.md)
- [Rules for lanes, phases and colours](2026-12-25-1605-rules-for-lanes-phases-and-colours.md)
- [Rules for requests, turns and merging](2026-12-25-1606-rules-for-requests-turns-and-merging.md)
- [Rules for starting, building and landing](2026-12-25-1607-rules-for-starting-building-and-landing.md)
- [Rules for agents and new tasks](2026-12-25-1608-rules-for-agents-and-new-tasks.md)
- [Rules for threads, questions and prototypes](2026-12-25-1609-rules-for-threads-questions-and-prototypes.md)

A later decision that changes one of those rules says so at its top, as for any other ADR.

## Considered

- **Adding each rule to the older ADR nearest to it**: a dated decision would then say things nobody decided that day.
- **A word limit instead of a sentence limit**: a sentence limit is what the owner approved, and a long entry shows in review.
- **Cutting the Board page files table too**: it is a map of files, not a set of words, and tasks name their files from it.
