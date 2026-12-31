# A test signals only a command that has its handler

Status: accepted (lovek4d/kickflip#2235)

## Context

The test of Ctrl-C through `turn` hung during two landings. Its command was a shell line that trapped SIGINT, wrote a
ready file and then ran `wait`. macOS's `/bin/sh`, bash 3.2, can miss a signal that lands as it goes into `wait`, which
then lasted until the command's `sleep` ended.

Measured on a Mac:

- The shell line alone, with no turn, under load, missed 6 of 1200 signals sent within 12 ms of its ready file, all of
  them sent under 1 ms after it.
- With the `sleep` then ended by hand, a run that had missed its signal either ran the trap as `wait` returned or, more
  often, ended without running it.
- The test itself, under load, hung 2 of 750 times. Both times the turn had taken the signal and its `kill` of the
  command's group had succeeded.

So the signal was lost in the shell, not in `turn`. The same line run by hand misses a real Ctrl-C that lands there too.

## Decision

A test that signals a command once it says it is ready uses a command that can't miss the signal from then on: a node
script that adds its handler before it writes the ready file. A shell's `trap` set before the ready file is not enough
when the shell goes on to `wait`.

`turn` is unchanged.

## Consequences

The test no longer shows a shell line's own trap answering Ctrl-C. `turn` sends the signal the same way whatever the
command is.
