# The board's own lines and commits name each ref in full

Status: accepted (lovek4d/kickflip#1502, 12/08). Amends [agents pass each PR, issue or ticket as a ref object](2026-12-08-0634-agents-pass-each-pr-issue-or-ticket-as-a-ref-object.md), which left the board's own lines, titles and outside text as they were, and [outside text cites only external refs, and a subject ends with its ticket](2026-11-24-2100-outside-text-cites-only-external-refs-and-a-subject-ends-with-its-ticket.md), whose subject ended " (#N)" and whose cites named a ticket and PR as stored.

## Context

The owner (12/07): "always show the full reference." The ref-object slice held agents' words to it. This is the third slice: the lines the board writes itself, the titles agents give, and the text that leaves the board. A hub line saying "Merged PR #51." and a commit ending " (#1193)" named a ref only by its number, which reads as the wrong repo wherever the text lands outside the board's repo (a Linear mirror, a cross-repo PR comment, a fork).

## Decision

**A hub line keeps its refs as objects.** Each `board/hub-lines.mjs` kind that names a PR, an issue or a ticket takes it as a ref (`{type, project, id}`) and its line is stored `{text, refs}`, the text holding `{refN}` where each goes, as an agent's line does:
- PR lines: PR found on a branch, CI passed, a fix run started or failed, a rebase failed, Merged PR(s), already merged, PRs closed, a move to In Review on a PR opening, and an outside PR dep's merge or close unblocking a card.
- Ticket lines: created, filed on another board, moved, assigned, left, closed, commented, failed, pulled in and closed upstream.

The length rule counts each ref at its long form, so a line fits however it is drawn. A ref named twice in one line is one ref. `hubText` and every reader that prints a line (`item thread`, the push, the Linear mirror) write the long form. A line's `ticket {id, url}` keeps the ticket's long form as its id.

**Commits and PR titles name each ticket in full.** `commitRefs` gives the ticket and every Refs trailer as `owner/repo#N` (`TEAM-N` on Linear), so a land's subject ends " (owner/repo#N)" and its trailers read `Refs: owner/repo#N`; the squash merge, the PR title and the brief's standard read the same. A subject already ending with its ticket short, " (#N)", ends with it in full instead, once. The outside-text cite of a task names its ticket and PRs in full.

**Titles take refs.** `item add`, `item set`, `item triage` and `reply` take `--ref` for `--title` as for their words: a bare `#N` in a title is refused, and a placeholder is written in full, since a title is the PR's title and the commit's subject.

**Outside text names refs in full.** A ticket comment ("PR opened: [title (owner/repo#N)](url)") carries the long title. Text an agent writes that leaves the board, a PR's title and body, `pr comment`, `pr reply` and a Slack post, is refused for a short `#N` on a board with a repo, naming the `owner/repo#N` to write.

## Consequences

- A hub line names refs and tasks differently: a PR, issue or ticket is a stored ref, while a task stays its card's label (`Unblocked: A1 is done`).
- Lines written before this keep their text.
- CLI outputs and record reasons ("draft PR #100 opened", "#7: landed and done") stay short; they are the agent's own read.
- A GitHub board with no repo has no full form, so its tickets stay `#N` in lines, commits and titles.
- A land's commit message isn't checked for short refs: a release lists earlier subjects, which end " (#N)".
- The subject room the brief gives shrinks by the repo's length.
