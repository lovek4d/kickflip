# A fork's hub files a Merge upstream task for each new release

Superseded by [setup prepares an empty hub](2026-12-30-2230-setup-prepares-an-empty-hub.md): the hub files no such task, no clone asks npm, and every land squashes.

Issue #1270, after #1255 made `kickflip init --fork`. A fork's checkout is a clone, and until now the hub never
checked npm for a clone, so a fork never heard of a new kickflip release. The owner picked the two answers below:
a fork follows upstream's release tags, not upstream's main, and a newer release comes as a Merge upstream task on
the fork's Kickflip Hub board, ready when auto update is on and in Todo when it is off.

## Decision

- **A fork is a checkout whose `upstream` remote is lovek4d/kickflip and whose origin is not**
  (`hub/upstream-merge.mjs` forkOf, read once as the hub starts). Upstream's own clone, whose origin is upstream,
  stays a clone that never asks npm. An npm install is unchanged.
- **The npm check runs for a fork, on its usual cadence** (`hub/upgrade.mjs`, given `merge`). A newer version on npm
  files a task in place of a pull, at once, whether or not the owner is away: filing a task restarts nothing. The
  hub restarts later, when the task lands and the clone restarter sees HEAD move.
- **Filing fetches the tag first.** `git fetch --no-tags upstream +refs/tags/v<x.y.z>:refs/tags/v<x.y.z>` in the
  checkout, so the builder's worktree has the tag to merge. A failed fetch, or no board working in the checkout,
  files nothing, logs `kickflip upstream merge failed: …`, answers a tap with `check failed: …`, and the next check
  tries again.
- **The task is `chore: merge upstream v<x.y.z>`, large, on the board whose folder is the checkout**
  (`board/cards.mjs` fileUpstreamMerge). Its notes tell the builder to `git merge` the tag on its branch and resolve
  conflicts against the fork's changes, asking where a conflict is a real choice. The title is Conventional because
  builder start refuses any other title, and it becomes the land's commit subject.
- **Auto update decides how it is filed.** On: staged, then readied with the line "Filed ready by the hub: …", so the
  pull builds it like any ready task. Off: discussing in Todo, marked waiting on the owner's Implement.
- **Each version is filed once.** The board's `data/upstream-merges.json`, `{<version>: {key, at}}`, keeps the task
  each version got, so a hub restart, a later check, or a task closed Won't do never files that version again. A tick
  and a tap checking at the same moment share one filing.
- **The task is marked, and its land keeps the merge commit.** The hub sets `upstream_merge: v<x.y.z>` on the card,
  and the land reads it (`board/cards.mjs` commitRefs). Every other land squashes the branch into one commit. That
  would drop the merge parent and pull in every upstream commit's trailers, so the next release's merge would start
  from the old fork point and could hit the same conflicts again. For a marked task the land
  (`board/worktree.mjs` landUpstreamMerge) skips the squash and the rebase, and makes one merge commit instead:
  - its parents are main and the tag's commit;
  - its tree is the branch's (the branch's own `git merge`, with any conflict fixes in it or after), with whatever
    main gained since the branch left it merged in through `git merge-tree`;
  - its subject is the task's title, with the Refs trailer.

  Upstream's history stays reachable from main, so the next release's merge starts at this tag. A conflict with
  main is still refused, naming the files, and so is a branch that hasn't merged the tag. The task's notes tell
  the builder to settle such a conflict with `git merge main` on the branch, never a rebase, which would drop the
  merge. The affected tests still
  run.
- **The version line shows the merge.** While the checkout's package.json is older than the filed version, the hub
  page's footer reads `0.24.2 > 0.25.0 (merge)` as a link to the task, in place of the button that checks npm. A
  fork keeps the auto update box.

## Considered

- **Following upstream's main.** Newer code and smaller merges, but untested by a release run. The owner picked tags.
- **A tap on the version line runs `git merge`.** A clean merge would land with no test run, and a conflict would
  still need a task. The owner picked the task.
- **Holding the filing until the owner is away, as an npm pull waits.** The pull waits because it restarts the hub;
  filing doesn't, and with auto update off the owner should see the task at once.
- **Landing a marked task by fast-forwarding the branch as it is.** The branch's history would then carry the
  builder's fix-up commits and need its own rebase onto a moved main. One merge commit made at the land keeps main's
  history to one commit per task, as the squash does.
- **Finding an already filed task by its title on the board.** A task archived or retitled would be filed again; the
  record keeps the answer whatever happens to the card.
