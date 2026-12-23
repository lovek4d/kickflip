# A reader is optional for a new task, and a build reply opens with its solution

The owner asked that the first reply to an ask to build something say how the orchestrator would solve it. Triage reads no code, and reading it in the orchestrator's own conversation costs tokens on every later turn.

- The reply to an ask to build or fix something opens with how the orchestrator would solve it, whether or not anything was read for it. Every board replies this way: no setting.
- After sorting a new task, the orchestrator may send a reader ([research and review are one reader agent](2026-12-23-0100-research-and-review-are-one-reader-agent.md)) when reading would help it take the task in: how to solve it, why something happens, whether it is already covered, how big it is, whether to split it, what it touches. Sonnet is the suggestion for a first read.
- No kind of ask starts a reader by rule, and nothing is refused, counted or prompted for when none is sent. The orchestrator judges; nothing parses the ask's text.
- The words live in the investigate wait's Next and SKILL.md's Discuss line.

A separate triage agent, launched for every build ask, was ruled out: a reader already does the job, and a read is only worth its cost when the board and the ask don't say enough.
