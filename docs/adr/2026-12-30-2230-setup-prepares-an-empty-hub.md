# Setup prepares an empty hub

The owner, 2026-12-30: "drop the forking mechanism for now, users that want that can figure it out. clean it out completely, from init and related logic. setting up kickflip should only prepare an empty hub".

This replaces:

- [init --fork forks kickflip, links it and makes a Kickflip Hub board](2026-11-28-2211-init-fork-forks-kickflip-links-it-and-makes-a-kickflip-hub-board.md)
- [init asks fork or base and records the choice](2026-11-30-1200-init-asks-fork-or-base-and-records-the-choice.md)
- [A fork's hub files a Merge upstream task for each new release](2026-11-30-1300-a-forks-hub-files-a-merge-upstream-task-for-each-new-release.md)
- [Every init on a fork host sees to the kickflip board](2026-12-04-1130-every-init-on-a-fork-host-sees-to-the-kickflip-board.md)

## Decision

- **`kickflip init` prepares the host and an empty hub:** the links, the settings, the hooks and the hub's service. It makes no board, clones nothing, calls GitHub only for doctor's checks that gh and git reach it, and takes no `--fork` or `--base`. Its one question left is whether Claude Code may run board commands without checks ([the board CLI is one allowed command](2026-12-05-0040-the-board-cli-is-one-allowed-command.md)).
- **No install choice is kept.** An `install` key an older init wrote in settings.json is left there and read by nothing, and doctor has no install line.
- **A clone never asks npm, whatever its remotes are.** `hub/upgrade.mjs` tells a clone by its `.git`. The hub files no Merge upstream task, and `kickflip update` in a clone still says to pull.
- **Every land squashes.** None keeps a merge commit.
- **The release scripts don't look at whose repo origin is.** Someone who releases from a repo of their own numbers its tags as they like.
- **A folder worked in place stays the owner's.** New board still refuses a repo whose clone would be that folder, and deleting a closed board still keeps it, since a folder joined in the clone home needs both.

## A host already on a fork

It keeps running from its checkout, with its board, and nothing of it is deleted. Its owner pulls new versions by hand, with `git pull upstream main` or a merge of a release's tag. An open Merge upstream task is an ordinary task, so its land squashes the merge; merging by hand in the checkout keeps upstream's history.

To go back to the npm package:

```sh
npm uninstall -g @lovek4d/kickflip
npm i -g @lovek4d/kickflip
rm ~/.claude/skills/kickflip
kickflip init
```

The first line takes off the link to the checkout. The third is needed because init refuses to replace a skill link that points at another install. The checkout and its board stay.

## Considered

- **A Fork kickflip button in the hub,** in place of the question. The owner dropped forking whole.
- **Refusing `--fork` and `--base` by name.** That keeps words for a thing that is gone. Init reads past them, as it does any flag it doesn't know.
