# A nightly run's result is saved before it gives its turn back

Status: accepted (lovek4d/kickflip#2146)

Amends [A hub restart takes up the night's suite where it was](2026-12-24-1150-a-hub-restart-takes-up-the-nights-suite-where-it-was.md).

## Context

The run gave the host's turn back as its tests ended, and saved the result once its checkout was removed. A hub restart
for new code waiting in the line ([A hub restart for new code takes its turn in the line](2026-12-24-0230-a-hub-restart-for-new-code-takes-its-turn-in-the-line.md))
took the turn and stopped the hub in between, so on 12/26 a night's finished run of every test was lost and run again.

## Decision

A run whose tests ended has its result saved while it still holds the host's turn. Only a run whose tests were cut off
is no result. Telling the boards comes after, and a hub that stops first leaves it to the next one.

## Consequences

- The owner's Restart hub and a stop, which take no turn, still cut a running suite off.
