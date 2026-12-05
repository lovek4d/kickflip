# The skill is capped at its kept word count

Follows [the skill keeps its handoffs, and the reference moves to a doc](2026-12-05-0115-the-skill-keeps-its-handoffs-and-the-reference-moves-to-a-doc.md).

SKILL.md had grown by one-line additions to about 36,000 words, and an earlier round of moving words into code did not stop it. Every board's orchestrator loads all of it.

## Decision

`bin/skill-size.test.mjs` fails when SKILL.md has more words than its cap, naming the count and the cap. The cap is the file's size when the test was added, 1071 words, counted as `wc -w` counts them. An addition cuts as many words as it adds, or goes where its moment is: a wait's Next, an event line, a refusal, a command's `--help`, a brief, or `docs/reference.md`. A cut lowers the cap with it.

## Considered

- The size right after the cut, 1033 words: later changes added their own lines, so holding to it meant cutting words in the same change as the test.
- A limit on each paragraph too: the total already makes an addition pay for itself.
