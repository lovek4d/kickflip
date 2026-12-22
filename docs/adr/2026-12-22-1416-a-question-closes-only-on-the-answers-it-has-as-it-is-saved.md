# A question closes only on the answers it has as it is saved

Status: accepted (#1878). Follows [every change to a shared file is an edit](2026-12-22-1251-every-change-to-a-shared-file-is-an-edit.md).

## Context

A question is in `data/owner.json` and its answers are in the event log, so the file's lock alone doesn't show whether the owner has answered. Each command that closed, moved or followed a question read both, did other work, then saved. An answer sent in between was closed over: the question read as settled by the orchestrator, or as a duplicate, and the owner's answer waited on nobody.

A build's record had the same gap with other facts: `builder verified` stamps every call made before it, so a call recorded while it ran passed unread, and two helpers asked for under one name at once left only the second.

## Decision

Each change to the questions file and to a run's record is an edit, and what it is decided on is read in the edit:

- **The answers are read inside the edit**, after the time the question is resolved at is taken. An answer that comes later still has a later time, so it reads as a new answer (`ownerQuestion`), as an answer to a resolved question always has.
- **An answer that came since the command started stops a close by the orchestrator.** `question settle`, `question resolve` and `question move` refuse, naming the question, and change none. The board's own closes, a request the owner sends from a question and the overnight triage's rerun, leave that question as it is and go on.
- **A `question resolve --implement` or `--close` marks its task inside the edit**, before the question reads resolved, so a refusal leaves no mark. It loads the task first: an archived task comes back with its questions, which edits the questions file, so an edit of that file never calls `loadItem` for a task that may be archived.
- **`question move` blocks and relates its tasks before the edit**, since `item set` can edit the questions file itself. A question answered in between moves nothing, and the blocks stay, for the orchestrator to keep or clear once it has read the answer.
- **`builder verified` refuses when a call was recorded as it ran.**
- **`agent launch` checks its name inside the edit** that writes the helper's record.
- **A change to an open record does nothing to one closed meanwhile**: a pause, a stop or a second close.

An edit that changes nothing writes nothing ([an edit that changes nothing saves nothing](2026-12-22-1416-an-edit-that-changes-nothing-saves-nothing.md)), but it still takes the file's lock. A change here that often has nothing to do reads first and skips the edit, and the edit decides again.

## Considered

- **Letting the later write win.** The answer would still show, since its time is compared with the close's, but only where it is the later of the two. One sent a moment before the close was lost.
- **Taking the event log's lock too.** An append takes no lock, and one more would slow every event for a gap the times already cover.
