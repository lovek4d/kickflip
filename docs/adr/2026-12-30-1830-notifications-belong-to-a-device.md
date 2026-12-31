# Notifications belong to a device

Supersedes [Integrations lists each device with notifications on](2026-11-05-2010-integrations-lists-each-device-with-notifications-on.md), and refines [every push goes to every device](2026-11-05-2230-every-push-goes-to-every-device.md).

The hub kept two lists: devices signed in with a PIN, and push subscriptions. Nothing linked them, so signing a device out left its notifications going, and Hub settings had a page for each. The owner asked for notifications to fold into Devices: "Notifications go away with a device removal, notifications becomes a leaf of each device".

## Decision

- **One list.** A device in `owner-sign-in.json` keeps its subscription as `push`, with its own `on` (`hub/device-notifications.mjs`). A device that gets notifications and never signed in with a PIN is a record of its own there, `{id, push}`, with no sign-in hash, so no request can sign in as it.
- **A push goes to every device whose Notifications are on.** Every sender reads that one list. Test sends as any push does, so with Push notifications off it says "Could not send".
- **Off keeps the subscription.** So a device can be turned on again from any other. One that never subscribed can only be turned on there, since its browser has to ask.
- **Removing a device ends its notifications.** `kickflip unlink` and `kickflip sign-out` do too; `sign-out` leaves the devices that never signed in, which Devices can remove.
- **A page's repeat never adds a device.** Each page posts its browser's subscription as it loads, with its sign-in cookie. That links the subscription to its device, or replaces one the browser renewed (`was`, the endpoint it posted before), and keeps the device's on or off. The hub adds a subscription it doesn't hold only when the post says the owner turned notifications on there. The answer says whether the device gets them, which the sidebar's Turn on row follows.
- **The upgrade drops nobody.** Every read counts an older `push/subs.json` as devices that never signed in, and the first change, the hub's start at the latest, saves them so and deletes the file, under one lock. Each stays such a device until its page next loads and links it.
- **Hub settings has one page, Devices:** Push notifications and Reminders, which belong to no device, then each device with its Notifications under it, then Blocked devices and Sign in a device. The Integrations row links to it. Old `#notifications` and `#push` links open it.

## Considered

- **A list of removed subscriptions,** so a removed device's page can't bring it back. Not needed: the upgrade holds every old subscription, so one the hub doesn't hold was removed or is gone.
- **Matching old subscriptions to devices by browser and name.** A guess that could put one device's switch on another. The cookie says which it is on the next load.
- **Unsubscribing the browser when turned off.** Then only that device could turn it on again.
