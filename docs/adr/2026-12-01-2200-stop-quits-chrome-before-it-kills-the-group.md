# stop() quits Chrome over DevTools before it kills the group

On macOS each Chrome launch copies Chrome.app to a `com.google.Chrome.code_sign_clone/code_sign_clone.<rand>` dir under
the user temp dir, and removes it on a clean quit only. `stop()` SIGKILLed the process group (see
2026-11-22-2350-a-test-files-headless-chrome-ends-with-it.md), so every render check and test file left a clone behind;
old versions' clones pinned their blocks and took gigabytes.

`stop()` now sends `Browser.close` on the browser DevTools socket (the path on line 2 of `DevToolsActivePort`), waits up
to 5 seconds for the leader to exit, then SIGKILLs the group as before, so a hung or unreachable Chrome is still ended.

Measured: Chrome removes its own clone about a second after launch, so only a Chrome killed before then leaves one. A
stop right after the launch, as a quick render check makes, left its clone on the SIGKILL and left none with the quit.

Not chosen: diffing the clone dir around a launch to delete the new entry. It races with other Chromes launching at the
same time and removes a directory Chrome owns.

Not covered: the process-exit handler and `sweepOrphanChromes` still SIGKILL, so a test file that is cut off or killed
still leaves its clone.
