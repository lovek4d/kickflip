# The logo's arrows show the state

Status: accepted (owner, 12/26, lovek4d/kickflip#2112). Supersedes [the logo dot carries the hub state](2026-11-12-1000-the-logo-dot-carries-the-hub-state.md) but for its plain refresh, and amends [the logo is the owner's skateboard](2026-12-25-1730-the-logo-is-the-owners-skateboard.md) and [a busy host shows only on the Hub row and the logo dot](2026-11-06-1305-a-busy-host-shows-only-on-the-hub-row-and-the-logo-dot.md).

The logo carried a dot in its corner for the hub's state. The skateboard's two turning arrows can say it themselves, so the dot goes and the arrows take the state's colour.

| State, highest first | Arrows | Pulse |
| --- | --- | --- |
| Fault: Claude not listening, a server down, or the page can't reach the host | red | still |
| Busy: the busy host keeps something from running | grey | pulsing |
| Paused: a pause does | grey | pulsing |
| Working: an agent runs | orange, the drawing's own #f0ad54 | pulsing |
| Thinking: the orchestrator's own turn | blue | pulsing |
| Idle | grey | still |

- **Two logos, two scopes.** The page header's logo shows the board you are on. The sidebar's shows the whole host: the highest state of all its boards. A page of no board shows the host's on both. So another board's fault turns the sidebar's logo red and leaves the header's alone.
- **Busy and paused show only while something waits on them.** That is what the hold itself keeps from running: a run it stopped, a launch that would go now without it, a land or test run waiting for the host, and at the usage limit whatever waits on the orchestrator. A ready task waiting for a slot or its blocker isn't held, nor is an agent that runs on. With nothing held, the logo reads working, thinking or idle as if there were no hold. The pulse tells the two greys apart: something is still to come. The board works it out from the launches it already lists as due and the gate that already holds them (`board/board-hold.mjs`), with no rule of its own.
- **An exception to the colour rule.** The rule says a lower colour never hides a higher one, and here grey hides orange: work held back is what the owner wants to know, even while another agent runs. The order above is the owner's, for the logo's arrows alone.
- **The header is never redrawn.** The state is an attribute on `<html>` for each logo and the stylesheet does the rest, so the fill fades and the pulse is the board's one pulse. The sidebar's repaints leave its head in place for the same reason. With reduced motion nothing moves. Each logo's label and hover text say its state in words.
- **A new version is still a dot,** blue, at the top right of the header's logo, where the logo's state dot sat before the arrows took the state (owner, 12/26, lovek4d/kickflip#2159). It lies over the skateboard's upper end. It is no state, and it is the only thing that draws one.
- **An icon stays orange.** The browser tab, notifications, the sign-in page and the Home Screen keep the PNG. The headers draw the same shapes inline, and `hub/logo.test.mjs` holds them to `docs/logo/skateboard.svg`. Before any data the arrows are orange too.

The sidebar's rows, the Hub row and the pause banner are unchanged. The board menu's Orchestrator row now reads Thinking, in blue, during the orchestrator's own turn, as its board's row does; it read Working in orange, which is an agent's word.

Considered: moving the dot to another corner, which still put a second mark on the drawing; and green for idle, which says "done and well" of a board where nothing happened.
