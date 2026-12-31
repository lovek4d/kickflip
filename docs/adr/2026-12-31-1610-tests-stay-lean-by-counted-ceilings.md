# Tests stay lean by counted ceilings

Status: accepted, 2026-12-31 (lovek4d/kickflip#2284). Extends [The suite keeps one test per path and splits the board CLI
tests](2026-11-05-2240-the-suite-keeps-one-test-per-path-and-splits-the-board-cli-tests.md) and [Each land behaviour is
tested at one seam](2026-12-22-0620-each-land-behaviour-is-tested-at-one-seam.md).

## Context

A read of the whole suite found nearly every test on a path still in use. What it found to cut was repetition: one rule
tested in the function, the server and the command; tables whose cases ran the same code; a git repo or a program made
for each case; and tests of a stylesheet's value, a sentence's words or a removed thing's absence. Most of these broke a
rule already written down, and had come back since.

The browser tests each built their own page and their own phone. The pages lacked what app.html's carries, such as its
shape number, and Chrome's mobile emulation can put a page back at its top by itself just after a script's scroll, so
some failed where no real page would.

## Decision

- **The rules are in AGENTS.md**, under Tests.
- **What a check can count, one counts.** `shared/test-costs.test.mjs` counts four things in each test file's source: git
  repos made, node programs started, stylesheet reads, and screens set by hand. A file is allowed one repo, one program
  and none of the others. One that holds more has its count in `shared/test-cost-ceilings.json`, which may only fall and
  merges by each line's minimum, as the size ceilings do.
- **A style test that came from a fault stays**, as do the named colour and layout guards. Its reads are in the ceilings.
- **A browser test's page is app.html's own**: `appPage` (`board/app-page.mjs`) takes its `<html>` tag, metas,
  stylesheets and scripts from it. A small fixture of a few elements stays a page of its own.
- **A browser test's phone is `setScreen`** (`shared/test-helpers.mjs`): the size, a finger, and scrollbars that take no
  width, without the mobile emulation.
- **A release names each migration every ledger lists**, so its code and tests can go.

## Considered

- Counting repos and programs as a test runs: the true cost, but it needs a wrapper round git and node in every test.
  The source count misses a helper called once per case, which review still has to see.
- Refusing stylesheet reads outright: several tests hold a fault that nothing else would catch.

## Consequences

- That one rule has one test, that a table's cases differ, and that nothing tests a removed thing are for review alone.
- A test that needs a second repo or program adds a line to the ceilings, which shows in its diff.
