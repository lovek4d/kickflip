# Only Grill, Prototype and Visual are the owner's buttons

Amends [/review in a thread launches a reviewer](2026-11-16-2300-review-in-a-thread-launches-a-reviewer.md), [Review sits in every request row](2026-11-19-0930-review-sits-in-every-request-row.md) and [a /name runs a Claude Code skill beside the work](2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md), each where it puts Review or Research in the request row.

The owner (12/22): "Drop the research button, keep that only as an orchestrator tool if it needs to look into a specific topic more deeply without taking on the context itself. Same for review. Gpv become the sole buttons."

## Decision

- **Three buttons.** The request row is Grill, Prototype and Visual, in a thread's box, on a question and under the New task box. Review and Research go from the table the row is drawn from, with their Alt keys. The orchestrator can still start all three.
- **Review and research are the orchestrator's.** It briefs a reviewer or a research planner on its own judgement, when a topic needs reading it doesn't want in its own context, and when the owner asks in words. `item brief --kind reviewer|research`, the runs, the research phase and the reviewer's findings are as before.
- **A grill is for finding the questions.** The orchestrator asks one or two clear decisions itself, and sends a grill when the code must be read to find them, or when the owner asks for one, however few are open.
- **An agent's ask still names them.** `--request reviewer|research` on `item add --ask` and on a handoff files as before, through the orchestrator's triage.
- **The owner's send is refused.** A page drawn before may still hold either button, or an unsent tap of one, so the board refuses their events, and the owner's ask with either request, in words, recording nothing. The hub's New task route refuses them too, except from a handoff.
- **Old threads read as they did.** A thread may hold either button's event, so its line still reads "Review requested" or "Research requested".

Reviewing PRs, the Reviewers list and "Review on GitHub" are other things and don't change, and /name still runs any Claude Code skill.
