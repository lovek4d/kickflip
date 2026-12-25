# A dropped setting is caught without the network

The [upgrade test names each setting dropped on purpose](2026-12-21-2230-the-upgrade-test-names-each-setting-dropped-on-purpose.md), but it installs the last npm release, so it runs only in the nightly suite and the release check. Removing Auto Review ([Auto Review comes out until it is designed again](2026-12-25-1400-auto-review-comes-out-until-it-is-designed-again.md)) landed without listing `auto_review`, and main then failed both.

A second test in `bin/upgrade.test.mjs` needs no network: it reads each key `board/migrations.mjs` drops with `dropBoardKey` or `dropBoardDefault`, and fails on one that `DROPPED_SETTINGS` lacks. A migration that drops or renames a setting another way is not seen, and the nightly suite still catches it.
