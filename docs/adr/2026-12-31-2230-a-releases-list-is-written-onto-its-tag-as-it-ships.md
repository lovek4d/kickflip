# A release's list is written onto its tag as it ships

lovek4d/kickflip#2319. Amends [land tags a release commit and pushes the tag](2026-11-12-1251-land-tags-a-release-commit-and-pushes-the-tag.md), which kept the release commit's list as built, and [a land squashes under a release commit](2026-12-15-1434-a-land-squashes-under-a-release-commit-and-a-kept-body-holds-only-while-its-commits-do.md) on where that list comes from.

## Context

`scripts/release.mjs` listed what a release held into its commit message as the builder ran it. The land rebased that commit onto a newer main and kept the message, so a release that waited shipped changes its list left out: v0.35.0 holds four. The next release lists from that tag on, so no list ever named them.

## Decision

- **`.kickflip/release ship` writes the list**, into the message of an annotated tag: the subjects of the commits since the `v*` tag before the landed commit. Ship runs on the landed commit, so a change that merged while the release waited is in the release and on its list.
- **The release commit carries no list.** Nothing read it: the release workflow makes no GitHub release, and the update row shows only the version.
- **A change made on the release's own branch stays listed.** The land squashes it into the release commit, so the squash writes its subject into that commit's detail, and ship adds the detail to the tag's list.

GitHub's tests on the commit that landed are not checked before the tag: the release workflow runs the suite on the tag before it publishes.

## Considered

- Making the list and the check of GitHub's tests again when the land rebases the release: each move of main starts the list, GitHub's run and the land's tests over.
- Landing the release by a merge, so that it is tagged where it was made: it holds only what was there when prepared, and the land needs a second way in.
