# Linear shows a task's messages, questions and prototypes, each as a comment of its own

Status: accepted (lovek4d/kickflip#2111)

Amends [A board can mirror each task's thread on its Linear issue](2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md),
for what goes out to Linear, [The signature names the model in an italic line](2026-12-10-1519-the-signature-names-the-model-in-an-italic-line.md),
for how a comment on Linear is signed, and [A builder's question and its answer are status lines](2026-12-23-1840-a-builders-question-and-its-answer-are-status-lines.md),
for the mirror's part.

## Context

The mirror copied every thread line, a poll's worth in one comment, each led by `**claude:**` and the whole signed at the
end. The owner, reading Linear on a phone: "need to workshop how we show these status lines. Maybe we restrict it to only
showing messages for now. But also need a way to show questions and prototypes. And the header of each task should be more
clear, claude: at the start is not enough". Linear heads every comment with the owner's name, since the hub posts with the
owner's key, so only the comment's own words can say who is speaking.

## Decision

- **Only messages cross**, each as one comment: the orchestrator's and the agents' to the owner, and the owner's own
  written on the board. No status, run, ticket, link or phase line does, nor what came from GitHub, Slack, another board or
  another session. Which line is what is read from its stored fields (`board/mirror-lines.mjs`).
- **The first line says who.** `🛹 **Kickflip** · Orchestrator`, or the agent's name in its place; the owner's own is
  `💬 **<name>** · on the Kickflip board`. This replaces the signature on what a board posts to a Linear issue for
  its agents, the mirror on or off. The board's own answer to a command is headed `🛹 **Kickflip**` alone. GitHub and Slack
  keep the signature, and so does a comment that a session of no board makes through the hub.
- **A question is its own comment**: its context, a line for each option under the letter that answers it, the recommended
  one marked, and how to answer. Once it is answered or closed, that comment is edited in place to say so, with the
  question as it was asked folded under it, and no second comment tells the answer.
- **A prototype is a comment** with a picture of each option at a phone's width, kept in Linear's own storage, and the
  link. A visual is the same with one picture, the top of the page. Pictures are there because the link opens only on the
  owner's own network. A page that can't be drawn posts without its picture.
- **A reader's report is in its comment**, its conclusion open and the rest in a fold.
- **A reply goes under the comment it answers**, or on the issue itself when that comment is gone. A comment the owner
  writes under a question's reaches the orchestrator with that question named, so "B" alone can be read.
- **The command a task waits for stays the last line** of the comment that leaves it waiting. When only a status line came
  with the wait, it is a comment of its own.
- **Each line posts once.** A comment's id is made from the board, the task and the line, and Linear holds one comment per
  id, so a line posted again is the comment already there. A post whose answer is lost is looked up by its id before it
  counts as failed, and each line is marked as it goes, so a poll that fails partway goes on from there.
- **What was written before the update stays off.** A mirror kept in the earlier form starts again from the first poll.

## Considered

- One comment per poll with a better heading: a question could not be edited alone, nor a reply go under what it answers.
- A name and picture for kickflip in Linear itself: it needs an OAuth app in place of the owner's key.
- One picture of every option side by side: at a phone's width each option would be too small to read.
- Telling the answer in a comment of its own: the question would still read as open above it.
