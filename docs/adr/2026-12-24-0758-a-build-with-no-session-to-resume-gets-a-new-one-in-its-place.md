# A build with no session to resume gets a new one in its place

Status: accepted, 2026-12-24 (lovek4d/kickflip#1694)

Amends [builder resume updates a running builder or resumes a handed-back one](2026-11-16-0007-builder-resume-updates-a-running-builder-or-resumes-a-handed-back-one.md), which refused a build with no Claude session the board launched, since a fresh launch would have started without the orchestrator's words.

## Context

A Codex build that ended with no result, handed back once Codex was past its usage line, could not go on. `builder resume` refused it for having no Claude session and said to start a new build, and `builder start` on a board only checks in an agent the board already launched. The task went stale until someone sorted it out by hand. A Claude build whose session was never recorded was stuck the same way.

## Decision

- **`builder resume <key> --text <t>` takes these builds too.** It marks the build `rerun` as it marks any other. When the board server takes the mark and finds no session to resume, it starts a new build (takeover.mjs `takeOver`), of the kind `builder pick` names at that moment, in the same worktree with its commits. There is no new command.
- **The holds are a resume's.** A block refuses the command. A pause or a busy host leaves the mark waiting, and the new build starts once it lifts.
- **The brief carries the words** and the task's thread since the earlier build started. The new record names the run it takes over (`takes_over`) until its agent's `builder start`, so a launch a busy host held has them too.
- **The earlier build stays as a past run** with its own row. One whose process died with its record open is closed first; otherwise the new build would take up its kind.
- **An In Review task's build** goes the same way, on its open PR when it has one.
- **A dead lander with no session** gives way to the build it was landing, which resumes or starts over by the same rule.

A failed land or check still marks only a build with a session.

## Considered

Starting the build inside the command, as a reopened task's restart does. The mark already waits out a pause and a busy host, and a stop already takes it off, so the command would have needed both again.
