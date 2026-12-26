# The owner reads "staged"; the stored phase stays "staging"

Amended by [the open card's rows start at its links and drop Status, Review and CI](2026-11-15-0840-the-open-card-rows-start-at-its-links-and-drop-status-review-and-ci.md): the open card has no Status row. Amended by [a builder's line starts at its briefing](2026-12-26-0930-a-builders-line-starts-at-its-briefing.md): it reads briefing while the orchestrator prepares it.

Every word the owner sees for the staging phase reads "staged": the card's phase word and Status row, and the thread line "Marked as staged". The stored phase, `--phase staging`, the `staged` command and the code names stay "staging", so no item file, CLI call or event changes. The "waiting for orchestrator" line stays.

Thread lines written before this change keep their stored text "Marked as staging".
