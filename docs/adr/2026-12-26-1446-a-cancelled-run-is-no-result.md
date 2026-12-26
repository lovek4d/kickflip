# A cancelled run is no result

Amends [a red test run on main is a hub fault](2026-12-17-1153-a-red-test-run-on-main-is-a-hub-fault-and-a-release-refuses-it.md)
and [a release card waits in In Review until its release is published](2026-11-18-0200-a-release-card-waits-in-in-review-until-its-release-is-published.md).

lovek4d/kickflip#2150. A repo whose workflow cancels the run in progress when a newer push lands read as main failing:
the verdict counted `cancelled` as a failure, and main's watch reads only finished runs, so the cancelled run was the
newest finished one for as long as the run that took over kept going. Nothing was broken, and the board asked for a fix.

- **A cancelled run is no result.** `runsVerdict` (`shared/ci-runs.mjs`) judges each workflow by its newest run that
  wasn't cancelled. A workflow with only cancelled runs has a state of its own, `cancelled`; among several workflows
  running comes first, then failed, then cancelled, then passed, so a cancelled one never reads as passed. `failure`,
  `timed_out`, `startup_failure` and the rest are still failures.
- **Main's watch** opens no fault on `cancelled`, and keeps one that stands.
- **A release** refuses a commit whose run was cancelled, saying to run it again.
- **A tag's cancelled run** fails its release, "its run was cancelled": no newer push replaces a tag's run, so the
  release would otherwise read as publishing for good.
