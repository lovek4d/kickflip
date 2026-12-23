# A worktree clones its checkout's node_modules

Amends [A worktree links node_modules to its checkout's](2026-12-09-2140-a-worktree-links-node-modules-to-its-checkouts.md): a worktree gets a folder of its own, not a link.

`npm ci` in a worktree whose node_modules was the link followed it and emptied the checkout's node_modules, exit status 0, so nothing reported it (npm 11.21.3). `npm install` there replaced the link with a folder and left the checkout's alone. A builder can run either at any time.

- **A copy-on-write clone.** `board/node-modules-clone.mjs` copies the checkout's node_modules with `/bin/cp -cR` on macOS, and `cp -R --reflink=auto` on Linux, which copies in full where the disk can't clone. A link inside (a workspace, `.bin`) is copied as a link, so a relative one leads into the worktree.
- **Whole or absent.** The copy is made as `node_modules.cloning-<pid>-<uuid>` beside its place, then renamed. The next call removes one whose process is gone. A copy that fails refuses the build and leaves no worktree.
- **Where.** Where a worktree is made, and where tests run, as the link was; and when a base worktree on the owner's folder follows the folder.
- **The old link.** Only a link pointing at that checkout's node_modules is replaced. Any other link stays.
- **Cost.** Cloning this repo's folder (43 MB, 655 files) took 0.07 s. A folder of 39,300 files (3.1 GB) took 5 s and 2.4 s to remove, on macOS, which clones file by file. So every caller waits without holding the event loop ([Making a worktree never holds the board](2026-12-22-1835-making-a-worktree-never-holds-the-board.md)).
- **It doesn't follow.** A package installed in the checkout later doesn't show up in a worktree that already has its copy, as it did through the link. A new worktree gets it. An existing one needs its own `npm ci`.

Considered:
- removing the link before each script: a builder can run `npm ci` itself at any time.
- a line in the reference telling agents not to run `npm ci`: the checkout would still be emptied by whoever hadn't read it.
