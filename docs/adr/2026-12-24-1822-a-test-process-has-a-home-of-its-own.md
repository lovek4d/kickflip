# A test process has a HOME of its own

`board/planner-beside.test.mjs` launches a planner, and the launch asks the usage gate, which read this Mac's `~/.claude/kickflip`. While usage was past the pause line, or the hub paused by hand, the test failed: every landing that ran it failed it, ran it again on main and could report main as broken.

**`shared/temp-dir.mjs` gives a test process a scratch HOME as it loads**, with a git identity of its own. A test that reads or writes a board makes its folder there ([Test runs wait while the host is busy and leave nothing behind](2026-11-14-1217-test-runs-wait-while-the-host-is-busy-and-leave-nothing-behind.md)), so the account's usage, settings and machine state reach none of them, and a new one needs no line for it. `KICKFLIP_TEST_HOME` marks the HOME as chosen: a process a test starts keeps the HOME the test gives it.

`shared/scratch-home.mjs` stays for a test that needs the path of its HOME, or that imports a module reading HOME as it loads before anything imports `temp-dir.mjs`.

Not chosen: a line in each test, which the next test would forget; and a check in the usage and settings readers for a test reading the account's home, which puts test code in the product for a read that the default already leaves no way to make.
