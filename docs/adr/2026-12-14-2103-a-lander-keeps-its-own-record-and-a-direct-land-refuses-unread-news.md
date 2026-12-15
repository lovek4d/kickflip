# A lander keeps its own record, and a direct land refuses unread news

Status: accepted, 2026-12-14 (#1659)

## Context

[A resume marked on a lander's record is the card's run](2026-12-14-1928-a-resume-marked-on-a-landers-record-is-the-cards-run.md)
fixed a resume dropped because the lander ran on the card's main record, `agents/<id>.json`, labelled `Lander`. The
lander's `builder start` wrote over the build it landed: it kept the verification and worktree, but the build's label,
calls, hand-back and session went to a slim past record. A resume after a land then found a lander's record where the
build's was, and every reader of the main record had to tell the two apart by label.

The same ADR made builder done's hand-back refuse news that reached the build while its tests ran. A build that lands
directly (no calls, no PR) takes another path, finishCard, and that path checked news only at builder done's start. A
test whose own test file ran `builder resume` while the land's tests ran showed it: the land fast-forwarded main and
closed the card Done with the news still on the record, unread.

## Decision

- **A lander runs on `agents/<id>@lander.json`** (agent-kinds.mjs `LANDER_AGENT`). `builder start --label Lander` goes
  there by its label and takes the build's worktree and verification from the main record, which it leaves as it closed.
  The board launches a lander, a resume of the builder's session included (headless.mjs `landByBuilder`), under the
  lander's own launch claim and records its session on the lander's record. A lander's progress, notes, calls, asks and
  done act on its record while it runs and the main build doesn't (builder-news.mjs `landerAgent`), so the brief's
  commands stay as they are.
- **The lander owns the build while it runs.** `ownsBuild` (main or lander) gates what only the card's build does: a
  done that finishes the card, news, the builder's thread line, a pause (builder-news.mjs `openBuild`, domain.mjs
  `pauseWork`) and its resume under the lander's claim. A resume marked by `builder resume` after a land goes on the main
  record, so the builder's own session resumes; a lander only takes news while it runs.
- **A past run is kept from the main record only**, when the next build starts over it. The lander's own record is
  started over by the next lander.
- **A direct land refuses unread news** (finish.mjs `finishCard`, `news: true` from builder done). It reads the record's
  news under the land lock, after the tests and before the fast-forward (land.mjs `landInTurn`'s `sync`), and before a
  PR's push or a held land's ready mark. News there refuses the done as builder done's start does, delivering it, with
  the record still open.

The rebase and fix runs still run on the main record.

## Consequences

- A builder's record, calls and session survive its land, so a resume after a land always finds the builder.
- A main record labelled `Lander` exists only from before this change; runs.mjs `takeRerun` still relabels it Builder.
- Words passed to a build while its land's tests run reach it in every finish: hand-back, direct land and PR.
