# The Hub row is one word, and Host load says the rest

Status: accepted (owner, 12/26, lovek4d/kickflip#2177). Amends [the hub reads Healthy, Degraded or a site down](2026-11-03-0501-the-hub-reads-healthy-degraded-or-a-site-down.md), [a busy host shows only on the Hub row and the logo dot](2026-11-06-1305-a-busy-host-shows-only-on-the-hub-row-and-the-logo-dot.md) and [a minute of swapping holds work](2026-12-04-0305-a-minute-of-swapping-holds-work-and-the-reason-says-the-rate.md).

The Hub row carried details beside its word: minutes and a swapping rate under busy, a time under paused, and counts of sites and links under down and degraded. The owner: "Drop extra details in sidebar under busy etc, that should only go in the host load modal. single status should handle sidebar."

- **The row is a dot and one word.** The first that holds wins: **down** (red), **degraded** (orange), **busy** (orange), **paused** (grey), else **healthy** (green). "down" carries no count, since the site's own row says which one.
- **The word is always there and opens Host load,** healthy included, once the sidebar's data has come: before that, nobody has read the host. Each word ends with a muted `›`, the sign that it opens, and its tap area is the line's height. Healthy alone is in regular weight, so a board's orange stands out over it. (Owner, 12/31, lovek4d/kickflip#2310: the cards had left healthy with no word, and so no way to Host load.)
- **Busy reads before paused,** as on the logo's arrows ([the logo's arrows show the state](2026-12-26-0700-the-logos-arrows-show-the-state.md)). The sidebar's data no longer marks the host busy only while no pause is on: the machine's state says busy.
- **Host load says the rest,** a line under its title for each state that holds: the sites down, the failing links by site and name, how long and why the host is busy, and when a pause ends. Healthy adds none. The lines draw from the sidebar's data, so they show before the load is read, and change while the sheet is open.
- **The Hub page's Health keeps its detail** of sites up and links failing. It reads the same word, so "down" there too.
- **The usage bars and the notifications line stay** on the row.

`offline`, red and above them all, is a later task's word.
