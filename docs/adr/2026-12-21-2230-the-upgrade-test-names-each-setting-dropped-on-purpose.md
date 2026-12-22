# The upgrade test names each setting dropped on purpose

The [upgrade test](2026-12-09-1430-an-upgrade-test-installs-the-last-npm-release-and-reads-its-board.md) reads every setting the last npm release prints. Removing Auto serve ([A task serves only on its button](2026-12-21-1655-a-task-serves-only-on-its-button.md)) dropped `auto_build`, so the test failed the release check of 0.31.0.

`bin/upgrade.test.mjs` lists such a setting in `DROPPED_SETTINGS` and leaves it out of what it compares. A setting that goes missing without being listed still fails. A change that drops a setting adds its key there.
