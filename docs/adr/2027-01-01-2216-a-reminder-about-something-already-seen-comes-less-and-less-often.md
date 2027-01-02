# A reminder about something already seen comes less and less often

lovek4d/kickflip#2344, 2027-01-01.

Amends [the owner's acts remind in a minute, the rest in ten](2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md): its two times stay, and a wait already picked up now backs off.

## Context

A wait nothing could end reminded every 10 minutes for ever: one Prototype request did 238 times in two days, about $0.12 each. Once one wait was due, the reminder also named every other wait owed and reset its clock.

## Decision

**A wait that was picked up and hasn't changed reminds after 10 minutes, then 20, 40, 80, 160, and every 4 hours from there** (`remindAfter`, `board/wait-step.mjs`).

- What the owner did, with no answer yet, still reminds each minute, and a wait not picked up each 10.
- A change to the wait starts it again: its next step, its pickup, when it became owed, or whether the owner waits on an answer. One that had backed off then counts its 10 minutes from the change.
- A reminder names the waits that are due and no other, and the rest keep their own clocks. Waits due at the same check still share one reminder.

The stored list keeps the count as `reminded`.
