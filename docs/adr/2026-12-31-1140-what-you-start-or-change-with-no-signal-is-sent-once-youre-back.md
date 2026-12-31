# What you start or change with no signal is sent once you're back

lovek4d/kickflip#2252. A card's taps already went by themselves once the host was back in reach
([A failed send retries by itself, and an X takes it back](2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md)),
and so did a setting changed on an open page
([A change sent again runs once and never undoes a newer one](2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md)).
A few buttons that start something on the host still failed with an error or in silence, and settings opened with no
signal couldn't be changed at all. This takes both in, with those two decisions' timing, clock and refusals.

## Buttons that start something on the host

Resume on a course, a failed start's Retry and Dismiss, Pull on main, main's Rebuild and Bump, and turning on this
device's notifications go through `changes.js` as a `tap`:

- **The button says it is being sent again,** as every retried tap does.
- **It is kept in the page alone,** so a reload drops it. Each acts on the host, and one going off long after its tap
  would surprise the owner.
- **Pull and Resume have an ✕ while they retry.** A late Pull brings commits the owner hadn't seen, and a course resumed
  late starts a session nobody is waiting for. The others do nothing the owner would want undone.
- **A course opens only when its first try got through,** as the owner may be reading something else by a later one.
- **A refusal ends it and says why,** where the button is, or in a toast once that is gone. The hub's routes for these
  answer in JSON, since an answer without a reason reads as no answer and is tried again.

A sign-in PIN being voided goes the same way. The files of a question whose page was left are a draft, which
[is kept on the device until its server answers](2026-12-31-1134-a-draft-is-kept-on-the-device-until-its-server-answers.md).

Left to one try on purpose: stopping a process, Exit orchestrator, Restart hub, Claude's sign-in and its cancel, showing
a PIN and the test notification. Each is about this moment, and a late one could stop or end something started since. A
sign-in cancel that fails says so. New board and New course are one try too: their sheet keeps every word, with Start
there to tap again.

## Settings with no signal

- **Board settings, Hub settings and the hub page take changes over their saved copy,** under the line "What you change is
  sent once the board is back." Each is sent by itself once the host is in reach.
- **The live answer lands in place.** A control nobody touched takes it, and one the owner changed keeps their change until
  the host has taken it. Settings no longer closes and opens again for it.
- **The latest change wins by the device's clock,** as before: tapped here at 2:04 with no signal, changed on another
  device at 2:08 and sent from here at 2:15, the setting stays as the 2:08 one, and this device shows that value.
- **A change sends only what the owner changed,** so one made over an old copy undoes nothing else: a schedule its edited
  fields, the reviewers the ones ticked or unticked, and the rules a kept rule's id without its words. Rules and reviewers are then ordered one by one
  ([A change to a list goes by each entry's own time](2026-12-31-1157-a-change-to-a-list-goes-by-each-entrys-own-time.md)).
- **A few controls wait for the live answer and say why** when tapped (`HubKit.holdUntilLive`): what has to ask the host
  first, which is the repo's branches, Linear's teams and projects, turning on Pull in issues, a sign-in and a PIN, and
  what a late or mistaken try could harm, which is reopening or deleting a closed board and restarting the hub. Close
  board and Rename board ask the host as they open, so they wait too.
- **A copy of another shape stays read only,** as this page may read it wrong, and Settings opens again live once the
  board answers.

## Considered

- **Keeping the taps through a reload,** as settings are. A reload is the owner's way of starting over, and a Pull or a
  Rebuild from an hour ago is not what they expect after one.
- **Holding every control until the live answer,** as both pages did. It protects against changing something off an old
  value, which sending only what changed, with its time, already does.
