# A brief says what isn't heavy

Status: accepted (lovek4d/kickflip#1985)

Amends [One heavy job runs at a time on the host](2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md).

## Context

The briefs named only what is heavy. Planners queued screenshot scripts and builders queued type checks behind the
lands, each waiting many minutes for a command of a few seconds.

## Decision

The briefs' line also says that screenshots, a page check, one test file and a type check run plainly. Planners' and
readers' briefs keep the line: a reader may benchmark. SKILL.md's clause names only the heavy kinds, which fits its
word cap. `turn`, its line and its order are unchanged.
