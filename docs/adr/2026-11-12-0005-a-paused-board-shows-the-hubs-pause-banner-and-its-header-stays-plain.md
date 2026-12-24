# A paused board shows the hub's pause banner, and its header stays plain

Superseded in part by [only the hub pauses by hand](2026-12-24-0307-only-the-hub-pauses-by-hand.md): Pause board is gone, so every pause on a board has the banner.

While usage is paused the board's header time and refresh arrow keep their normal colour (red stays for a stopped or offline board). The board shows the hub's own `HubUI.pauseBanner` at the top, with Keep going (or Stop, or Resume for Pause hub), its forms posting to the hub's `/_hub/settings/` endpoints. Pause board has no hub form, so it shows no banner and the header title says it.
