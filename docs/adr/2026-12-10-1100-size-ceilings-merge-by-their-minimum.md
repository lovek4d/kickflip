# Size ceilings merge by their minimum

The source-size ceilings ([Source files may not grow past 48 KB; oversized ones only shrink](2026-12-09-1400-source-files-may-not-grow-past-48-kb.md)) were an object literal in `shared/source-size.test.mjs`. Every build that trims a held file lowers its line, so two such builds landing close together conflicted there, and each conflict cost a builder resume and a fresh land.

The conflict is always mechanical: each side only lowers or deletes ceilings. So the ceilings live in `shared/source-ceilings.json`, a flat `{path: bytes}` object sorted by path, one entry per line, and `.gitattributes` gives it `merge=ceilings`. That driver, `scripts/merge-ceilings.mjs`, writes each file's lower ceiling of the two sides, drops a file either side dropped from the base, and keeps a file only one side added at that side's value.

git reads a merge driver's command from config, never from the repo, so `registerMergeDrivers` (`shared/merge-drivers.mjs`) writes `merge.ceilings.driver` into the repo's config when the checkout holds the script: when the board makes a worktree, before a land's rebase, and in `kickflip init` / `doctor --fix` for the clone. Worktrees share their repo's config, so a builder's own `git rebase` uses it too. A repo without the script gets no entry, and a checkout where the driver is unregistered falls back to git's line merge, as before.

The command is `node scripts/merge-ceilings.mjs %O %A %B`, relative: git runs a merge driver from the worktree's top, so each worktree merges with its own copy of the script.

Rejected: resolving the conflict inside the land, which helps only the land and not a builder's or a helper's rebase or merge.
