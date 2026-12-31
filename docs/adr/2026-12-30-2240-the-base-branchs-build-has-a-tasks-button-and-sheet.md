# The base branch's build has a task's Build button and sheet

Status: accepted (lovek4d/kickflip#2218, owner 12/26: "Base branch build also needs some kind of experience to see build
progress like preview builds"; 12/30, picking the first of the drawn bars: "One Build button, with Visit inside the
sheet")

Amended 2026-12-31 (lovek4d/kickflip#2275): as a task's, the button is blue while its build waits its turn, and orange
only once it builds ([One Build button carries a task's build](2026-12-23-0345-one-build-button-carries-a-tasks-build.md)).

Amends:

- [One Build button carries a task's build](2026-12-23-0345-one-build-button-carries-a-tasks-build.md): "Main's bar keeps
  its own" no longer holds, and `GET /api/try/log` answers for `main` too.
- [Rules for starting, building and landing](2026-12-25-1607-rules-for-starting-building-and-landing.md), under Install:
  the bar had Updating… or Update failed beside Visit or Install, and Update failed opened a sheet of the last 40 lines
  with Retry.
- [Notes ride the board's sync, and a failing main's log rides the board](2026-11-15-1200-notes-ride-the-boards-sync.md):
  no log rides the board.

## Context

While the base branch built, its bar said Updating… and could not be tapped. Its output showed only after a failure, as
the last 40 lines in a sheet of its own.

## Decision

- **The bar has one button, in a task's words and colours**: orange Building… or Waiting…, green Built, red Build. It
  opens the build sheet. A bar whose build is none of these has no button.
- **It is the same build sheet**, titled with the branch, its output live from `GET /api/try/log?key=main`. Its head
  names the commit being built and, while an older version is up, that one's: "a1b2c3d still up".
- **Visit or Install is always in the foot.** Until the new build is up it opens the older version, gray, as "Visit
  (stale)", and a line says so. With none up it is disabled.
- **Beside it is what a tap would do**: Bump while the newest commit builds or waits by itself, Rebuild while an older
  one builds or after a failure, and nothing once the build is the owner's or up
  ([the base branch's own build gives way to all other work](2026-12-29-2115-the-base-branchs-own-build-gives-way-to-all-other-work.md)).
- **There is no Kill.** The hub builds the base branch by itself, so it would start the same commit again.
- **A refused tap says why in the foot**, as the base branch has no thread for its line.

## Consequences

- Opening the version that is up takes two taps.
- An app's older install link is known without the commit it is of, so its line names none.

Considered: Visit staying on the bar beside a button for the build's state. It keeps Visit one tap away, and the owner
picked the one button.
