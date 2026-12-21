# A visual is an HTML page, and a written answer is a thread message

Status: accepted, 2026-12-21 (#1774)

Replaces [A report for the owner goes to a visual, never a local path](2026-11-18-2345-a-report-for-the-owner-goes-to-a-visual-never-a-local-path.md),
and amends [Research is a Todo phase its planner reports in](2026-12-05-0236-research-is-a-todo-phase-its-planner-reports-in.md)
and [The board writes status lines, and only the orchestrator writes messages](2026-11-09-1200-the-board-writes-status-lines-and-only-the-orchestrator-writes-messages.md).

## Context

`visual add` took a Markdown report and drew it as a plain document. The research brief offered that route, and research
agents took it nearly every time: half of ten days' visuals were pages of prose behind a link. The owner: "written answers
that can be an md just become a regular thread message, perhaps labeled from the agent instead of orchestrator if
relevant. visuals should be html pages."

## Decision

- **`visual add` takes only an `.html` page.** Any other file is refused, naming the thread message as the place for a
  written answer. The Markdown renderer for visuals is gone; pages it already drew stay as they are.
- **`answer post <key> --file <answer.md>` puts an agent's written answer in the thread as its own message**
  (`board/thread-posts.mjs` `postAnswer`), titled with the agent's name from its launch stamp, "Research planner" or
  "Reviewer". Only a research or reviewer agent posts one, on the task it runs on.
- **It is kept whole.** The reports it replaces ran from 6,000 to 20,000 characters, so the orchestrator's 2,000 character
  limit doesn't apply. The thread clamps a long message under Show more, as it does any other.
- **It counts as unread and answers nothing.** The owner's message and the agent's finished run still wait on the
  orchestrator.
- **A research planner's answer is its report.** Its `builder done` takes the task back to discussing once the answer, or a
  page, is on the thread. Its brief asks for a page only where a finding reads better drawn.
- **A reviewer's findings stay a ranked list** (`reviewer post`); it answers a question it was asked with `answer post`.
- **The local-path guard stays**, on `thread` and on `answer post`: words naming a path in `/tmp`, the session scratchpad or
  `~/.claude/jobs` are refused, since the owner's phone can't open one.

The visual page template is unchanged here.
