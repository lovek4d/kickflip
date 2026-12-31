# init --fork forks kickflip, links it and makes a Kickflip Hub board

Superseded by [setup prepares an empty hub](2026-12-30-2230-setup-prepares-an-empty-hub.md): kickflip forks nothing. A folder worked in place still can't be a New board's clone, and a delete still keeps it.

Issue #1255. kickflip is public, so a user can run their own copy of it and change it at the code level, with a
board working on that copy. Until now, getting there meant cloning by hand, running `npm link` and `kickflip join`,
and nothing stopped a fork from cutting releases that would clash with upstream's v* tags.

## Decision

- **`kickflip init --fork` does the whole setup** (`bin/fork.mjs`). It reads the gh login (`gh api user`) and checks
  `<login>/kickflip` with `gh repo view`. A fork of lovek4d/kickflip is kept as it is. With no repo of that name,
  `gh repo fork lovek4d/kickflip --clone=false` makes the fork. A `<login>/kickflip` that isn't a fork of upstream is
  refused. A login that owns upstream forks nothing and clones upstream.
- **The checkout lives in the clone home**, `~/.claude/kickflip/repos/<login>/kickflip` (`hub/repos.mjs` repoPath,
  lowercased as every clone there is), cloned with `gh repo clone`. It has an `upstream` remote on lovek4d/kickflip:
  gh adds that remote for a fork, and init adds it when it's missing. A checkout already there is kept when its origin
  is the fork, and refused when origin is some other repo.
- **`npm link` from the checkout replaces the global install.** It gets `--prefix` with the running install's npm
  prefix (`bin/install.mjs` installPrefix), so the link replaces that same install. Then init runs again from the
  checkout. The skill links and the hub's service then point through the checkout (storedPath), and the hub restarts
  on its code.
- **The checkout joins as a plain background board named Kickflip Hub** (`kickflip join --name "Kickflip Hub"` run in
  it), with no hub flag. It is a local board, so its lands go into the checkout, and the clone restarter restarts the
  hub and board servers once HEAD moves. A rerun keeps the fork, the checkout and the board.
- **A folder a board works in place can't also be a New board's clone.** New board refuses a GitHub or remote repo
  whose clone path is the folder of a local board, open, starting on a folder or closed ("Already /<route>’s repo.").
  A hub-made clone is reset to origin on every poll, so that board's work would be lost. Deleting a closed local
  board keeps its folder even under the clone home. Without that, deleting Kickflip Hub would remove the checkout the
  hub runs from.
- **A fork cuts no releases.** `.kickflip/release check`, which land runs before a release task lands, and
  `scripts/release.mjs`, which a release task's builder runs, both refuse when the checkout's origin is a GitHub repo
  other than lovek4d/kickflip. So the fork's board refuses a release task.

## Considered

- **Forking from `npm i`.** An install script can't prompt, its output is hidden, and relinking the package while npm
  installs it is fragile. The fork step belongs in init.
- **Making Kickflip Hub the hub board (tmux).** The owner picked a plain background board: any board the setup makes
  runs in the background.
- **Refusing New board only on the running kickflip's clone path.** The local-board check covers the checkout once it
  has joined, and it also covers every other in-place board kept in the clone home.

Follow-ups: init asking fork or base, offering upstream's new releases as a merge on the fork, and switching back to
the npm package are separate tasks.
