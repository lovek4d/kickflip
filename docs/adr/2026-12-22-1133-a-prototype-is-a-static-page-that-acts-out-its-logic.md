# A prototype is a static page that acts out its logic

Status: accepted (lovek4d/kickflip#1825). Supersedes [a prototype round is a page in the board's base prototype worktree](2026-11-06-1500-a-prototype-round-is-a-page-in-the-boards-base-worktree.md), [a prototype page's landing shows its site's start steps](2026-11-14-1446-a-prototype-pages-landing-shows-its-sites-start-steps.md) and [the prototype serve's relay drops the headers that refuse a frame](2026-11-09-1830-the-prototype-serves-relay-drops-the-headers-that-refuse-a-frame.md), the in-situ half of [a prototype round is take files unless a board rule asks for in situ](2026-11-09-1300-a-prototype-round-is-take-files-unless-a-board-rule-asks-for-in-situ.md), and the serve and viewer parts of [a base move restarts the prototype serve](2026-11-07-1231-a-base-move-restarts-the-prototype-serve-and-a-demo-hub-never-restarts-itself.md).

A prototype round could be made two ways: take files the board draws itself, or a page served from a spare worktree of the repo with the repo's own build. The served way needed its own worktree, its own run on the hub, a relay, a landing for its start, a protocol between page and viewer and its own render check. Most rounds were take files. The owner asked to keep it simple and change only the pattern of the prototype itself.

## Decision

- **One kind of round: take files.** Each take is a static page that acts out the logic it proposes. Its buttons, state changes, waits and failures run on a small plain-JS simulation inside the take, so the owner tries the behaviour and not only the look.
- **A take draws its own switches** for the states that matter. The viewer's bar holds no states.
- **Served rounds are gone**: `prototype base`, `prototype add --served` and `--state`, the hub's try key `prototypes`, `api/try/prototypes`, the served landing, `shared/prototype-frame.js` and the served render check. The hub's try runs are for tasks and Main only.
- **What served rounds left behind goes by migration.** Each board drops its served records from `data/prototypes.json`. The hub removes each board's `worktrees/<route>-prototypes`, a closed board's too, with a plain `git worktree remove`. One holding changes, untracked pages or commits on no branch stays, and hub.log names it; nothing removes it later, and closing, renaming or deleting its board leaves it.
- **An old link to a served round** in a finished task's thread gets the board's 404, "This page isn’t on the board."

## Consequences

- A board rule that asks for in-situ rounds asks for something the board can't do, and needs rewording by its owner.
- A take can't run a repo's real pages. It reuses the repo's components by path or copy, fed fake data.

Considered: a viewer that compares takes side by side. The owner chose the new pattern alone, so the viewer is otherwise unchanged.
