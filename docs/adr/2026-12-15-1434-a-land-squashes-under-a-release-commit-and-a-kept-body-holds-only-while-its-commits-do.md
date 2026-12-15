# A land squashes under a release commit, and a kept body holds only while its commits do

Status: accepted (#1665, 12/15). Amends [every land squashes the branch into one commit](2026-11-11-2318-every-land-squashes-the-branch-into-one-commit.md) on which commit gives the message, and [a builder writes its PR's body by the repo's PR guide](2026-11-24-0300-a-builder-writes-its-prs-body-by-the-repos-pr-guide.md) on how long a kept body holds.

## Context

The 0.29.5 release (#1660) went to main as one commit, 26177da5, with no release in it. Its first round committed `chore(release): 0.29.5` with a hand-written message and handed back with a `--body-file`. The orchestrator resumed it. The resumed round reset that commit and made two: `fix(test): …`, then `scripts/release.mjs`'s `chore(release): 0.29.5` with its subject list. The verify's land squashed them:

- The subject was the first commit's, `fix(test): …`, since the squash takes the branch's first commit.
- The detail was the first round's kept PR body, prose about a commit that no longer existed. The kept body outlived the commits it described.

Land knows a release by the landed commit's subject (`release.mjs versionOf`). With `fix(test)` as the subject, the land saw no release, so the release script's check and ship never ran, and v0.29.5 was tagged by hand.

[Land tags a release commit and pushes the tag](2026-11-12-1251-land-tags-a-release-commit-and-pushes-the-tag.md) is out of date only in its title. Its own Amended line already says tagging moved to the repo's release script's `ship` ([a repo's .kickflip/release replaces land's tag release](2026-11-16-0200-a-repos-kickflip-release-replaces-lands-tag-release.md)). The land makes no tag of its own, as `board-land-merge-release.test.mjs` checks. The tag was missed because the squash hid the release subject, not because land stopped tagging.

## Decision

**A branch holding a release commit squashes under it.** `squash` (`board/land.mjs`) takes the branch's newest commit whose subject is `chore(release): <version>` as the message's source in place of the first commit. `squashMessage` (`board/commit-message.mjs`) keeps a release message's subject and its list of subjects as the detail, over `--title` and the kept PR body. The other commits' subjects are already in that list, since `scripts/release.mjs` lists every subject since the last tag, the branch's own included. Land still squashes: one commit per land holds, and the release script's check and ship run on that commit.

**A kept PR body holds only while the commits it was kept with do.** `keepPRBody` (`board/kept-pr-body.mjs`, moved out of `board/runs.mjs`) records the messages of the branch's commits beyond its base, local and origin's, as `agents/<id>.pr-body.commits.json` beside the body. `keptPRBody` returns the body only while each of those messages is still on the branch:
- A rebase keeps every message, so the body holds.
- A commit added on top (a review fix) keeps the body.
- A reset that commits again, or a reworded commit, drops a message, so the body is stale. The land then takes the first commit's detail, and a PR opens with `--text`, as with no body kept.

A body kept before this change has no commits file and holds as before.

## Consequences

- A release card lands as `chore(release): <version>` with its subject list, however many commits its branch has and in whatever order.
- A resumed build that rewrites its commits needs a fresh `--body-file` for its PR body; without one its own commit's detail is used.
- A board with PRs merges through GitHub's squash, which this doesn't touch.
