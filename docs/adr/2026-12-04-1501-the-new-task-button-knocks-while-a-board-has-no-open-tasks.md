# The New task button knocks while a board has no open tasks

A new user needs to find where to start without the tutorial teaching it, so the board's + draws attention to itself
on a board with nothing open.

## Decision

- The board view's + takes the `pulsing` class while Todo, In Progress and In Review are empty, a board whose tasks
  are all Done included. A New ask in the New strip counts as a task, an unsent one included, so filing a task ends
  the pulse at once; opening and closing the New task box does not. Another board's question in the New strip and a
  PR in Auto Review are not tasks. The Hub page's + never pulses.
- The look is a knock every 3 s: the + swells to 1.1 while a ring runs out to 22px and fades, about 1.2 s moving
  then 1.8 s still. It animates `scale`, so the pressed `transform` still applies. Under reduced motion it is a still
  4px ring.
- The ring is `--accent`: a blue cue, information for the owner to see (AGENTS.md, Colour priority).
- While the + pulses, the board's toasts sit 16px higher, clear of the ring.

## Considered

A continuous breathing ring, a glowing fill, a sharp blink in blue or orange, and an orange knock were drawn as
takes; the owner picked the blue knock every 3 s.
