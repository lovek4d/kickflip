# Every failed build names its reason, and only a serve has the port deadline

Status: accepted (#1663). Amends [a board's build script serves or builds each card and main](2026-11-01-1846-a-boards-build-script-serves-or-builds-each-card-and-main.md).

## Context

A failed run stored why it failed only for the base prototype serve. Main got `state: 'failed'` and nothing else: no line in its log, none in hub.log, no reason in try.json. A build script that exited 1 without printing an error left its own last line at the end of `data/try/main.log`, which the Update failed sheet then showed as if it were the cause.

Every run also had a 60-minute deadline for its `port <n>` line. An app build prints no port, so an iOS archive that ran past the hour was killed and failed with "No port line within 60 minutes."

## Decision

- **One reason for every failed run.** The hub works out one reason: the locked keychain, the run's error, the signal that stopped it, else its exit code (`The build script exited with code 1.`). It appends that line to the run's log unless the log already ends with it, writes `build /<route> <key>: failed (code N): <reason>` to hub.log, and stores the reason as `error` on the run's try.json entry, for main, cards and the base serve alike. A new run of a card clears the stored error. A card's thread `run-failed` line still names the log's last line where there is no keychain, error or signal.
- **Only a serve has the port deadline.** The 60-minute deadline is armed for the base serve and for a board whose kind is web: try.json's kind once a run has shown it, else app where a card has an install link. An app build has no deadline at all, not a longer one: no fixed time fits every archive, and the owner's Kill stops a hung one.
- **The CLI says when main rebuilds.** `settings set build-target`, when the target changes, and `script set` of the board's build script also print `main's build started; log data/try/main.log`, so a builder doesn't run the same script by hand beside the hub's build.
