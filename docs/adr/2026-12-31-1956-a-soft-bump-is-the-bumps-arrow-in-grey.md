# A soft bump is the bump's arrow in grey

Status: accepted (lovek4d/kickflip#2300, owner 12/31: "Soft bump is too ambiguous, show me other styles. Maybe just fainter even", then "A grey solid arrow" on the prototype)

Amends:

- [What blocks a bumped task gets a soft bump](2026-12-30-2234-what-blocks-a-bumped-task-gets-a-soft-bump.md): the mark.
- [A bumped card shows an orange up arrow](2026-12-14-1240-a-bumped-card-shows-an-orange-double-chevron.md): what a
  soft-bumped card shows.

## Context

A soft-bumped card showed the bump's arrow as an orange outline, which at that size looks like the bump itself.

## Decision

A soft-bumped card shows the same arrow as a bumped one, in the same size and place, in the quiet grey
(`--color-quiet`). It carries no label. A bump or unbump on its way keeps its pulse, so a still grey arrow is always a
soft bump.

## Considered

- The arrow fainter, which is very pale in the light theme and can look switched off.
- The arrow naming the bumped task ("for T-40"), which takes width a phone's card title needs.
- The arrow with a chain link.
