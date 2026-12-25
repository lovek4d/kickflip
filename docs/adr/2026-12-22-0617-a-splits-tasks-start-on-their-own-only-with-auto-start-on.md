# A split's tasks start on their own only with Auto start on

Superseded in part by [a split only splits, and each switch does its own half](2026-12-25-0240-a-split-only-splits-and-each-switch-does-its-own-half.md): Auto start stages a split's parts whether or not the original was staged.

Supersedes [an approved task's splits land in Todo as staging](2026-11-22-2221-an-approved-tasks-splits-land-in-todo-as-staging.md).

"Automatically stage split tickets" and Auto start both decided whether work starts without the owner's Start, and the
splits switch was on until set while Auto start was off. The owner (#1836): "Drop automatically stage split tickets,
leave it tied to auto implement (which should be renamed to auto start)".

## Decision

- **One switch.** `stage_splits` is gone: a split of a staged task, one the owner approved, files into Todo as staging
  while Auto start is on for the board (`board/autonomous.mjs` allowed(site, 'start')), and in backlog otherwise, as a
  split of a task not staging does. `item add` still refuses the other form, naming the one it takes.
- **The name is Auto start everywhere a setting is named**: the stored key `auto_start`, the action `start`, the
  settings name `auto-start` and its route. It was labelled so already while the key read `auto_implement`.
  `item implement` keeps its name.
- **A saved choice moves once** (`board/migrations.mjs` auto-start-hub and auto-start-board): `auto_implement`, the
  hub's default or a board's override, becomes `auto_start`, and `stage_splits` goes. No reader takes an old key.

## Left out

- Stored thread lines keep their `implement-switch` kind, whose words already say Auto start.
- ADR files keep their names.
