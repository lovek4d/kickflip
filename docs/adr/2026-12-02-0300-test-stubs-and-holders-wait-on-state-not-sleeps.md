# Test stubs and holders wait on state, not sleeps

The timer audit (docs/test-determinism-audit.md, group G5) found about 14 s a run of sleeps in the tests' own stubs and
stand-ins. Each now waits on the state it needs:

- leftovers-hub's stub git waits while a hold file exists; the test removes it once the hub has answered.
- restart-port's lingering child exits once the test writes a release file, after the held-port check.
- prototype-phone's probes await `PrototypeKit.drawn` (stage page) and two painted frames. The viewer page never
  resolves `drawn`, since its take draws in its frame, so its probe awaits the frames only.
- land-queue's holders release from the waiter's `onWait`, or once the joiner has joined.
- board-land asserts `maintenance.auto` is false instead of spinning to see no maintenance file.
- hub-settings' holder releases on a file a second process writes.
- agents drops its 200 ms negative sleep (`finish()` clears the scan before `launchAgent` resolves).
- headless mocks `setTimeout` and ticks `killAfter`.
- server-stale is unchanged: `launchAgent` reports no exit, and polling for one adds a timer wait of its own.

The tests still prove what they proved; only the waiting changed.
