# The hub page paints its last answer at once, and sends wait for the live one

Superseded in part by [What you start or change with no signal is sent once you're back](2026-12-31-1140-what-you-start-or-change-with-no-signal-is-sent-once-youre-back.md): the hub page takes changes over its saved copy, and `HubKit.holdUntilLive` holds only the few controls that need the live answer, each saying why.

T-423 part 1. The hub page showed "Loading" until the host answered, while a board page already paints its saved copy.

## Decision

`HubKit.live` saves each live answer in `BoardUI.pageCopy`, under the answer's URL, as `{shape, data}`, with the number of the data's shape (`app.html` `data-shape`, [a saved copy is keyed on its shape's number](2026-12-21-0856-a-saved-copy-is-keyed-on-its-shapes-number.md)). On open it reads that copy and paints all of it at once when its shape is the page's own; the header's time then says how old it is. The live answer paints over it. A failed first load paints "Offline" only when no saved answer is showing.

A copy of another shape is ignored, as the page may read it wrong, as with the board's copy (`readCopy`).

**Sends wait for the live answer.** The hub page's outbox holds its sends until the first load has answered or failed, and `HubKit.holdUntilLive` refuses every other button, checkbox, select and form submit under the page until then, with a toast, so a control added later is held without anyone listing it. A short list of reads is let through: the header, the New task box, the buttons that only open or close a sheet or Settings, disclosure toggles and links. A saved copy can be older than what the host holds (a request the hub already listed, a changed setting), so nothing is sent or changed off it. Until then an outbox row reads as held.

A save's answer is kept in the copy too, and an older answer never replaces a newer one: [the hub page shows the newest answer by the hub's stamp](2026-12-18-1810-the-hub-page-shows-the-newest-answer-by-the-hubs-stamp.md).

Served pages' copies are the worker's, a separate task (T-616).
