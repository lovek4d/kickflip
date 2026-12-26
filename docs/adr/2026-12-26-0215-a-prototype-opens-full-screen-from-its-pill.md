# A prototype opens full screen from its pill

Status: accepted (lovek4d/kickflip#2120). Amends [notes, prototypes and visuals open only in the board's sheet](2026-12-18-1857-notes-prototypes-and-visuals-open-only-in-the-sheet.md): a prototype still opens in the sheet, and from there one option can take the whole screen. Amended by [every choice is kept before it's confirmed](2026-12-26-0712-every-choice-is-kept-before-its-confirmed.md): the option a prototype showed is a synced draft, not part of the kept sheet.

A prototype that is about the whole screen, such as a page that scrolls, a sheet over the keyboard or a phone turned sideways, can't be judged inside the sheet's frame under a pill. Two were set up by hand as pages of their own, and opening one from a phone was a nuisance. The owner wanted "an immersive page that just represents the page and you navigate to it and then you swipe back", with little else changed, and picked "Full screen only, no asking" with the icon left of the pencil.

## Decision

- **A button on the pill**, left of the pencil, opens the option on screen at once. It writes nothing. It shows on an answered question and a past round too. One option with no question, which has no other control, gets a pill of this button alone.
- **The page is a demo**: the prototype's stage at `prototype-<topic>.demo?variant=<option>`, without the containment that makes the stage the box `position: fixed` is measured from, and with the phone's safe areas as padding. No agent makes it and nothing is recorded for it.
- **It keeps the wall.** It has the sign-in check of every page and the sandbox header of [previews run in a sandboxed opaque origin](2026-11-18-0523-previews-run-in-a-sandboxed-opaque-origin.md), so it reads nothing of the board and the board refuses what it sends. So it can't use the microphone or camera, which browsers refuse to such a page.
- **Its address doesn't end in `.html`**, which the hub, its worker and the router answer with the app shell.
- **It opens in the same window**, a history entry of its own, and nothing floats over it: going back is the browser's own swipe or button.
- **Back lands on the same option.** Where the browser dropped the board's page meanwhile, the kept sheet comes back as [a reload keeps open sheets](2026-12-25-1110-a-reload-closes-done-tasks-and-keeps-open-sheets.md) has it, and it now holds the option a prototype showed, so a reload and a switch of boards return to it too. Only the outermost page keeps a board's place: a prototype's viewer runs the board's scripts in a frame and shares the tab's storage, and as it went it had replaced what the board kept with nothing, so a reload with a prototype open lost the sheet.
- **It loads when opened**, from the host. A prototype [kept on the device](2026-12-25-1310-a-device-keeps-the-prototypes-of-active-tasks.md) opens with no signal, and its demo doesn't.
- **The render check loads it** at both widths beside the stage, so an option that breaks only full screen isn't published.

## Limits

A demo shows what the option draws, its own switches and notes included, and the kit's sheets, sidebar and Hub header are drawn in the page's flow as they are in the stage. When a page with the product alone is wanted, an agent draws it as a prototype of one option, which the same button opens.

## Considered

- **Asking an agent for a demo from the pill.** The owner chose full screen only: most prototypes open as they are.
- **A page on the hub's own origin**, as `kickflip page` serves. An agent's code there could do all the owner can.
- **A back button on the page.** Left out unless the swipe fails in the iPhone's Home Screen app, which only a real phone can show.
