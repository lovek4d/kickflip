# Types are checked from JSDoc and .d.ts in plain JavaScript

Nothing in kickflip was type-checked. A misspelled field on a stored card, question, thread line or run record read as `undefined` and failed later, far from the typo.

TypeScript checks the JavaScript as it is: no file is renamed and nothing is built or shipped.

- **A devDependency only.** `typescript` and `@types/node` are pinned devDependencies, so `npm ci` installs them and the npm package carries none of it (`package.json` files leaves out `*.d.ts`). `tsconfig.json` checks every `.mjs`, `.js` and `.cjs` with `checkJs` and `noEmit`, `strict` off to begin with.
- **The land runs it.** `shared/typecheck.test.mjs` runs `tsc -p .` and is a core test in `board/test-map.json`, so every land runs it. It finds TypeScript in the checkout's `node_modules`, else the main checkout's, since a builder's worktree has none. It fails when neither has it, naming `npm ci`, rather than skipping, so a land never passes unchecked.
- **The files that failed may only lose errors.** When the check came in, 311 files had type errors. The test holds each to its count as a ceiling, as the [source size cap](2026-12-09-1400-source-files-may-not-grow-past-48-kb.md) holds bytes: a file may lose errors and not gain one, and a file at none leaves the list. The list is in the test, not `tsconfig.json`'s `exclude`, because `exclude` doesn't keep out a file another file imports: tsc checks it anyway. A task that touches a listed file may fix its errors and lower its line.
- **The stored shapes first.** `board/stored.d.ts` declares `Item` and `ItemFile`, `Question` and `OwnerFile`, `ThreadLine` and `RunRecord`, written from what the code writes and what the boards' files hold. Modules name them in JSDoc. The readers and writers carry them: `cards.mjs` `loadItemFile`, `readThreadLog`, `appendThreadLine`, `readAgents` and `readOwner`, the one read of `owner.json`, and `runs.mjs` `readRecord`, the one read of a run's record. A field typed `unknown` has no shape written down yet; shaping one there is how the next task types it.

The JSDoc would have grown `cards.mjs` past its size ceiling, so the marks a board keeps on handed events (working, delivered, acted-on) moved from it to `board/marks.mjs`.

Moving to `.ts` files, or `strict`, stays open: each would be its own decision once the list is short.
