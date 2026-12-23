# A worktree links node_modules to its checkout's

Amended by [A worktree clones its checkout's node_modules](2026-12-22-1740-a-worktree-clones-its-checkouts-node-modules.md): the worktree gets a copy-on-write copy, not a link.

A builder's worktree had no node_modules. The type-check test ran tsc from the main checkout's node_modules. But tsconfig.json's `"types": ["node"]` and every import of a package (`esbuild` in scripts/build.mjs) resolved from the worktree. So tsc stopped at TS2688 ("Cannot find type definition file for 'node'") before it reported a file error, and every ceiling read as "no errors". The land's base checkout had the same gap, so the base failed too, and the land let the failure through. Passing `--typeRoots` fixed node's types only. Any other package import still failed.

- **Linked when made.** `board/node-modules-link.mjs` `linkNodeModules` links `<worktree>/node_modules` to the node_modules of the checkout whose `.git` the worktree shares. `board/worktree.mjs` calls it where a worktree is made: `makeWorktree` (through `buildAside`, before the move, for builders and helpers), `prWorktree`, and `onCheckout` (the land's and the nightly suite's base checkout). The worktree then sees the packages main installed: the type check, and any test that imports a devDependency.
- **Linked where tests run.** Worktrees made before the link have none, and a land's tests run in them. So `passTests`, which a land, a PR's push and the builder's `board test` each run, links the worktree before its tests, and so does a re-attached worktree in `makeWorktree`. A worktree that already has the link is left as it is, so the call is safe wherever tests run.
- **Nothing to link, no link.** A checkout with no node_modules folder (a shared clone nobody installed in, or a repo that isn't JavaScript) gets no link. A worktree that already has node_modules keeps its own, and a folder that isn't a git checkout gets none.
- **Ignored through info/exclude.** A .gitignore's `node_modules/` matches a folder, not a symlink, so git would list the link as untracked. Then removing the worktree would count it as a change, and `git add -A` would commit it. So the link's first use adds `/node_modules` to the repo's `info/exclude`, which every worktree of the repo shares, and leaves the repo's .gitignore alone.
- **Removal keeps the target.** `git worktree remove`, with or without `--force`, and `fs.rmSync` unlink the link and leave the checkout's packages in place.

Considered:
- `--typeRoots <main>/node_modules/@types` in the type-check test: fixes node's types but not `import 'esbuild'`.
- having the type-check test make the link itself: fixes that test alone, from inside a test, while the other tests and the builder's own `npx tsc` still lack the packages.
- `npm ci` in each worktree: slow and network-bound for every build, for packages the checkout already has.
