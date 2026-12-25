# No test starts the real Claude or reaches the clone

`board/go-ahead.test.mjs`, while it was being built, started a board server on sample tasks that were Ready, with no stand-in launcher. The server pulled them and launched real builders, in a scratch HOME with no keychain, so macOS put a "keychain not found" prompt on the owner's screen each time the test ran. The board wasn't in the test's manifest, so the builds fell back to the running kickflip clone and left two branches in it. The test passed.

**`shared/temp-dir.mjs` gives a test process a stand-in `claude`**, beside the HOME it gives it ([A test process has a HOME of its own](2026-12-24-1822-a-test-process-has-a-home-of-its-own.md)). `KICKFLIP_CLAUDE` names it, unless it is set already, and it comes first on `PATH`, for a test that unsets the variable or a program that runs `claude` by name. It exits 1 and notes the call. **A call fails the test file by name as its process exits**, since a launch that fails is something the board handles, and the test around it can pass. A test that means to start `claude` passes a `launch` or sets `KICKFLIP_CLAUDE`, as before. `kickflip doctor` finds `claude` through `claudeBin` too, so it reports on the one the boards run.

**A site the manifest doesn't list has no repo**: `builderRepo` refuses it, in a test or not. Every board server runs a listed board, so nothing outside tests needed the fallback. A command with no board at all (`land` run off the board) still works in the running clone, and refuses in a test process, whose running clone is the owner's checkout or a worktree of it.

A test file that never loads `temp-dir.mjs` has neither guard. It has no folder to keep a board in, so it starts no board server.

Not chosen: failing the single test that made the call. A launch outlives the test that caused it, and a hook in `temp-dir.mjs` would start the test runner in each plain script that takes a temp dir. Nor a refusal in `claudeBin`, which a program that runs `claude` by name passes by.
