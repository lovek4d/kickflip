# A test Chrome makes no copy of the app

lovek4d/kickflip#2147. Follows [stop() quits Chrome over DevTools before it kills the group](2026-12-01-2200-stop-quits-chrome-before-it-kills-the-group.md).

At each launch a Mac's Chrome copies its whole app into the account's temp folder, so that a running Chrome still passes macOS's signature check if it is updated on disk meanwhile. The Chromes here live for seconds or minutes.

**Decision.** `startChrome` starts every Chrome, the render check's too, with `--disable-features=MacAppCodeSignClone`. Chrome takes the last `--disable-features` of its command line, so a second one would turn this one off: another feature to disable joins the same list.

Measured once, on the browser test files, 5 at a time:

| | Without the flag | With it |
|---|---|---|
| Time | 210 s | 179 s |
| App copies made | 92 | 0 |
| Files written | about 198,000 | about 74,000 |

**The quit stays.** `stop()` still asks Chrome to quit before it kills the group. With no copy to remove, what that does is have Chrome remove its own files from its TMPDIR at once, which matters in a process that starts many Chromes before it ends.

**The risk.** A Chrome updated while one of these runs may fail macOS's signature check from then on. That was not tried.
