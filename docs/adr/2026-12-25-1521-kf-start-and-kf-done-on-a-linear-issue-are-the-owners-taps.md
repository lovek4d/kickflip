# !kf start and !kf done on a Linear issue are the owner's taps

Status: accepted (lovek4d/kickflip#2092)

Amends [Comments on a board's Linear issues reach its tasks](2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md),
where every comment was words and Start and Done were the board's alone,
[Every message wakes the orchestrator; only a kickflip message gets LLM words back](2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md)
for the codeword, and [The owner signs in with a link that sets a device cookie](2026-11-18-1200-the-owner-signs-in-with-a-link-that-sets-a-device-cookie.md)
for a tap with no cookie.

## Context

With Auto start or Close off, a task waits for the owner's Start or Done, which only the board could take. The owner:
"Linear needs a way to replace start and done when auto is off, maybe a suggestion on the last line before signature:
'Reply `!kf start <message>` to start this task'. Same for done." And on the name: "Should be strictly for !kf, let's
drop !kickflip in general. So even off mirroring becomes kickflip or !kf, no more @kf/kickflip either."

## Decision

- **Two commands.** A comment that begins `!kf start` or `!kf done`, in any case, by the owner (the Linear key's user), is
  their tap on that button, with the rest of the comment as its message. It works with Mirror Linear issues on or off,
  and on an issue the mirror doesn't cover.
- **Exactly that form** (`hub/codeword.mjs kfCommand`). The command comes first, and a space or the end follows the word:
  "!kf started the server" and "!kf done." are words. It is a typed command, as /name is, not meaning read from free text.
- **Anyone else's is a message**, and so is one kickflip posted.
- **The board reads the comment itself.** The hub holds no sign-in, and a request that says "the owner wrote start" would
  let any process on the Mac start a task. So the hub posts only the comment's id (`linear-command`), and the board
  reads it from Linear and checks its writer, its issue and its words before it runs the tap as the owner
  (`board/linear-command.mjs`, through `tickets/linear.mjs ownersComment`).
- **Every command is answered on the issue**, by the board's own fixed line: "Started", "Done", or why nothing changed
  (already started or done, a script waiting, an open question). The answer goes through the reply queue under the
  comment's id, so a comment read twice acts once and is answered once.
- **An open question refuses both.** The board's Start button skips the open questions, which the owner sees beside it; on
  Linear they may not know one is open.
- **The comment that leaves a task waiting offers the command**, on its last line before the signature. It comes from the
  task's stored ask for Start or Done (`waits_on_owner`), once an ask, only while that Auto switch is off and only on an
  issue assigned to the owner.
- **The orchestrator may answer a message that came with a command** on its issue, as one naming kickflip.
- **The codeword is kickflip as a word, or !kf.** No text offers @kickflip or !kickflip. They still count, since the word
  is in them, and nothing is kept for them.

## Considered

- **A sign-in for the hub.** It would let the hub act as the owner for everything, where this needs two taps.
- **Merge, answering a question, cancel, bump and block.** A merge is done on the pull request, and a comment in words
  answers a question.

## Consequences

- A command posted with the owner's own Linear account by another program is the owner's. kickflip's own posts are told
  apart by their recorded ids.
- A board with no open task on Linear hears no comments, so a command on a Done task's issue is answered only while the
  board has an open one.
- While a board's server is down its commands wait, and run once it is back.
