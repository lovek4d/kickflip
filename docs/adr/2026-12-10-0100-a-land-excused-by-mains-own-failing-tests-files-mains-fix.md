# A land excused by main's own failing tests files main's fix

Card #1572. [A land failing on main's own test blocks on main's fix](2026-11-17-0519-a-land-failing-on-mains-own-test-blocks-on-mains-fix.md)
let a land whose failing files all fail on main the same way go on, with a `Found:` call on the card's builder record.
That call went through `builder call`, which refuses a closed record, and a land after the orchestrator's
verification always runs on one: every such land threw and sent its build back with nothing to fix. A call written
there anyway would not help either: the orchestrator reads a card's calls only in its review before `builder
verified`, the excused land comes after, and the card goes to Done, so main stayed broken and nobody heard.

## Decision

- **The excused land files main's fix, as a held land does, and blocks nothing** (`finish.mjs` `excusedLand`). Both
  go through `mainFix`: an open card whose title names one of the failing files, by path or by name less `.mjs`, else
  an ask filed for the fix, related to the card. A held land's ask also blocks the card (`waitOnMainFix`); an excused
  land's does not, and the land goes on.
- **Repeats fold**: the next land excused by the same file finds that ask open by its title and files none.
- The land leaves no `Found:` call; the call, and its open-record check, stay the builder's.

## Consequences

- `waitOnMainFix` moved from `runs.mjs` to `finish.mjs`, beside its only caller.
- A base failure is still excused when the test errored before it checked anything (a type check that stopped at
  setup); telling that apart is left open.

Amended by [a land files main's fix once per failure](2026-12-10-2350-a-land-files-mains-fix-once-per-failure.md):
it follows the ask it filed through triage and folds, not the title, so a repeat files nothing. No title is read at all
since [a command's result is read from its exit code and JSON](2026-12-21-0140-a-commands-result-is-read-from-its-exit-code-and-json.md).

Amended by [a land excuses only a main failure whose test reached its checks](2026-12-10-0511-a-land-excuses-only-a-main-failure-whose-test-reached-its-checks.md):
a file that failed before its checks, in the run or on base, refuses the land.
